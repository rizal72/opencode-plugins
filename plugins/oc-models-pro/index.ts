// oc-models-pro — server half, for the desktop.
import { Plugin } from "@opencode/plugin"

import { aaIndex, type Measured } from "./aa.ts"
import { benchIndex, type Catalog } from "./bench.ts"
import { credits, goPlan, type Credits } from "./multipliers.ts"
import { rowOf } from "./offer.ts"
import { prefKey, readFavourites, toggleFavorite } from "./prefs.ts"
import { readRunePrefs } from "./rune-prefs.ts"
import { tagsFor } from "./tags.ts"
import { speedIndex } from "./tps.ts"
import { Models, type ModelsSnapshot } from "./rpc.ts"
import { arrangeFor, speedOf } from "./rows.ts"

/**
 * The fetch-backed sources keep their own TTLs; the measured speeds are worth a minute, which is also
 * what keeps a poll cheap.
 */
const CACHE_MS = 60_000

interface Sources {
	bench?: Catalog
	credits?: Map<string, Credits>
	creditsKnown: boolean
	estimated?: Map<string, Measured>
	measured?: Map<string, number>
}

export default Plugin.define({
	id: "oc-models-pro",
	async setup(ctx) {
		let cache: { at: number; value: ModelsSnapshot } | undefined

		/** The four sources, each failure named instead of swallowed. */
		async function sources(problems: string[], force: boolean): Promise<Sources> {
			const [plan, bench, estimates, speeds] = await Promise.allSettled([
				goPlan(force),
				benchIndex(),
				aaIndex(),
				speedIndex(),
			])
			const out: Sources = { creditsKnown: false }
			if (plan.status === "fulfilled" && plan.value) {
				out.credits = credits(plan.value.plan)
				out.creditsKnown = true
				// Served, but the live read failed: say the day the figures come from.
				if (plan.value.stale) problems.push("go plan: cached copy from " + plan.value.fetched)
			} else problems.push("go plan: no credit multipliers")
			if (bench.status === "fulfilled") out.bench = bench.value
			else problems.push("bench: no intelligence")
			if (estimates.status === "fulfilled") {
				out.estimated = estimates.value.index
				if (estimates.value.stale) problems.push("aa: speeds from " + estimates.value.stale)
				else if (estimates.value.failed) problems.push("aa: no scores and speeds")
			} else problems.push("aa: no scores and speeds")
			if (speeds.status === "fulfilled")
				out.measured = new Map([...speeds.value.speeds].map(([key, speed]) => [key, speed.tps]))
			else problems.push("measured: the session store could not be read")
			return out
		}

		async function build(force: boolean): Promise<ModelsSnapshot> {
			if (!force && cache && Date.now() - cache.at < CACHE_MS) return cache.value

			const problems: string[] = []
			const [models, providers, src] = await Promise.all([
				ctx.model.list({}),
				ctx.provider.list({}),
				sources(problems, force),
			])
			const offers: any[] = (models as any)?.data ?? (models as any) ?? []
			const names = new Map<string, string>(
				(((providers as any)?.data ?? (providers as any) ?? []) as any[]).map((provider) => [
					provider.id,
					provider.name,
				]),
			)
			const tags = tagsFor([...names].map(([id, name]) => ({ id, name })))

			const rows = offers.map((model) =>
				rowOf(model, {
					bench: src.bench ?? { index: new Map(), latest: new Map() },
					credits: src.credits ?? new Map(),
					estimated: src.estimated ?? new Map(),
					measured: src.measured ?? new Map(),
					providers: names,
					tags,
				}),
			)
			const withSpeed = rows.filter((row) => speedOf(row) !== undefined).length

			const favourites = readFavourites()
			if (!favourites) problems.push("model.json: favourites unreadable")
			const value: ModelsSnapshot = {
				rows,
				favorites: (favourites ?? []).map((entry) => prefKey(entry.providerID, entry.modelID)),
				offers: offers.length,
				withSpeed,
				credits: src.creditsKnown,
				...(problems.length ? { problems } : {}),
			}
			cache = { at: Date.now(), value }
			return value
		}

		await ctx.rpc.register(Models, {
			snapshot: async (input: any) => build(input?.force === true),
			/** The snapshot with the filters, the order and the blocks already applied: a client with no state
			 *  of its own draws this, and the rules stay in `rows.ts` for every surface that lists them. */
			arranged: async (input: any) => {
				const value = await build(input?.force === true)
				// `model.json` is the terminal's list, not Rune's: its failure belongs to the snapshot, and
				// repeating it here would report a file this call never reads.
				const problems = (value.problems ?? []).filter((line) => line !== "model.json: favourites unreadable")
				// Rune keeps its stars and its recents in its own SQLite file; a failed read is a problem of
				// this call, said out loud, not a row removed from the list.
				const prefs = await readRunePrefs({ force: input?.force === true })
				if (!prefs) problems.push("rune favourites: unreadable")
				return {
					sections: arrangeFor(value.rows, {
						sort: input.sort,
						...(input.direction !== undefined ? { direction: input.direction } : {}),
						scope: input.scope === "paying" || input.scope === "favorites" ? input.scope : "all",
						grouped: input.grouped === true,
						...(typeof input.inUse === "string" ? { inUse: input.inUse } : {}),
						favorites: prefs?.favorites ?? [],
						recent: prefs?.recent ?? [],
					}),
					favorites: prefs?.favorites ?? [],
					offers: value.offers,
					withSpeed: value.withSpeed,
					credits: value.credits,
					...(problems.length ? { problems } : {}),
				}
			},
			setFavorite: async (input: any) => {
				const on = toggleFavorite(String(input.providerID), String(input.modelID), input.on)
				// The rows carry no favourite flag, so the cache stays usable; the list is the only thing that moved.
				const favourites = readFavourites() ?? []
				const favorites = favourites.map((entry) => prefKey(entry.providerID, entry.modelID))
				if (cache) cache = { at: cache.at, value: { ...cache.value, favorites } }
				return { ok: on !== undefined, favorites }
			},
		})
	},
})
