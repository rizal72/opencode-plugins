#!/usr/bin/env node
// Fails when a compiled `tui.js` sits beside its `tui.tsx` in this repository.
//
// The loader resolves a plugin directory by file name and does not read `package.json`, so a `tui.js`
// beside the source wins and the local TUI half runs that build — frozen, silently, however often the
// `.tsx` is edited afterwards. `git status` cannot catch it: `plugins/*/tui.js` is ignored, which is how
// four plugins stayed stale through a whole evening of edits (2026-10-27). Hence a check, not a rule.
import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { Script } from "node:vm"
import { parseSync, traverse } from "@babel/core"
import presetTypeScript from "@babel/preset-typescript"

const root = new URL("..", import.meta.url).pathname
const plugins = join(root, "plugins")
const found = readdirSync(plugins, { withFileTypes: true })
	.filter((entry) => entry.isDirectory())
	.map((entry) => entry.name)
	.filter((name) => existsSync(join(plugins, name, "tui.js")))

if (found.length) {
	console.error("a tui.js shadows its tui.tsx — nothing would load the source:")
	for (const name of found) console.error("  plugins/" + name + "/tui.js")
	console.error("delete it: the compiled half belongs to the published package (`scripts/build-tui.mjs --out <dir>`)")
	process.exit(1)
}
console.log("check-source ok: no tui.js beside a tui.tsx")


// Fails when a package's GUI half would not reach the app as written. The app loads `gui/` from the installed
// package only through the `./gui-experimental` export, reads nothing but the manifest, scripts, locales and
// icons, and shows the manifest's own version in its plugin list; the scripts are CommonJS or the `.ts` modules
// they require, parsed here without running them. A script may ask at run time only for a file that sits in
// `gui/`, named with its extension, or for the host's `@opencode/`: anything else breaks in the app. Every miss
// below ships silently: the package installs and the desktop half is not there.
const ALLOWED = /^(plugin\.toml|([^/]+\/)?[^/]+(\.js|(?<!\.d)\.ts)|locales\/[^/]+\.json|icons\/[^/]+\.svg)$/
const problems = []
// The specifiers a script still asks for once its types are erased; undefined for one computed at run time.
const runtimeImports = (file) => {
	const found = []
	const ast = parseSync(readFileSync(file, "utf8"), {
		filename: file,
		babelrc: false,
		configFile: false,
		presets: [presetTypeScript],
	})
	traverse(ast, {
		"ImportDeclaration|ExportNamedDeclaration|ExportAllDeclaration"({ node }) {
			if (!node.source || node.importKind === "type" || node.exportKind === "type") return
			const names = node.specifiers ?? []
			if (names.length && names.every((name) => name.importKind === "type" || name.exportKind === "type")) return
			found.push(node.source.value)
		},
		// The app compiles only the `type` form of `import x = require()`.
		TSImportEqualsDeclaration({ node }) {
			if (node.importKind !== "type") throw new Error("`import x = require()` is not supported by the app")
		},
		"CallExpression|ImportExpression"({ node }) {
			const call = node.type === "ImportExpression" || node.callee.type === "Import" || node.callee.name === "require"
			const source = node.source ?? node.arguments[0]
			if (call) found.push(source?.type === "StringLiteral" ? source.value : undefined)
		},
	})
	return found
}
const walk = (dir) =>
	readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		// npm drops `.DS_Store`, and the app reads no dot file: neither can break what ships.
		if (entry.name.startsWith(".")) return []
		const path = join(dir, entry.name)
		return entry.isDirectory() ? walk(path) : [path]
	})
for (const name of readdirSync(plugins)) {
	const gui = join(plugins, name, "gui")
	if (!existsSync(join(gui, "plugin.toml"))) continue
	const manifest = JSON.parse(readFileSync(join(plugins, name, "package.json"), "utf8"))
	const toml = readFileSync(join(gui, "plugin.toml"), "utf8")
	if (manifest.exports?.["./gui-experimental"] !== "./gui/plugin.toml")
		problems.push(`${name}: ./gui-experimental must be "./gui/plugin.toml"`)
	if (!manifest.files?.includes("gui")) problems.push(`${name}: "files" must list "gui"`)
	const version = toml.match(/^version = "([^"]*)"$/m)?.[1]
	if (version !== manifest.version)
		problems.push(`${name}: gui/plugin.toml version ${version} differs from package.json ${manifest.version}`)
	const entry = toml.match(/^entry = "([^"]*)"$/m)?.[1] ?? "init.js"
	if (!existsSync(join(gui, entry))) problems.push(`${name}: entry gui/${entry} is missing`)
	for (const file of walk(gui)) {
		const rel = relative(gui, file)
		if (lstatSync(file).isSymbolicLink()) problems.push(`${name}: gui/${rel} is a symlink`)
		else if (!ALLOWED.test(rel)) problems.push(`${name}: gui/${rel} is a file the app never reads`)
		else if (/\.[jt]s$/.test(rel))
			try {
				if (rel.endsWith(".js"))
					new Script("(function (exports, require, module) {" + readFileSync(file, "utf8") + "\n})", { filename: file })
				for (const source of runtimeImports(file)) {
					if (source?.startsWith("@opencode/")) continue
					const target = source?.startsWith(".") && resolve(dirname(file), source)
					if (!target) problems.push(`${name}: gui/${rel} asks at run time for ${source ?? "a computed name"}`)
					else if (relative(gui, target).startsWith(".."))
						problems.push(`${name}: gui/${rel} imports "${source}" from outside gui/ at run time`)
					else if (!existsSync(target) || !lstatSync(target).isFile())
						problems.push(`${name}: gui/${rel} imports "${source}", which is not a file (name the extension)`)
				}
			} catch (error) {
				problems.push(`${name}: gui/${rel} does not parse: ${error.message}`)
			}
	}
}
if (problems.length) {
	console.error("a GUI half would not reach the app as written:")
	for (const line of problems) console.error("  " + line)
	process.exit(1)
}
console.log("check-source ok: every gui/ half is exported, listed, versioned and parses")
