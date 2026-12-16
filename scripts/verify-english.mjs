#!/usr/bin/env node
// n8n verification requires English-only node UI. This rejects any non-ASCII character in the text
// a user can see: everything in README.md, package.json and the codex (*.node.json) files, and
// every token of the node and credential TypeScript (strings, template literals, identifiers).
// TypeScript comments are not shipped to users and are not checked. SVG icons are not checked.
//
// With a directory, checks that package (after scripts/sync-shared.mjs has copied shared/ in);
// `--skip <path>` (relative to it, repeatable) leaves a folder out.
// Without one, checks the whole repository: every package under packages/ (skipping the gitignored
// copies of shared/) and shared/ itself, so no sync is needed first.
import { readFile, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const repoRoot = join(fileURLToPath(import.meta.url), '..', '..');
// The package to check, or the whole repository; a test may pass another directory to check.
if (process.argv[2]?.startsWith('--')) {
	process.stderr.write(
		`Usage: verify-english.mjs [packageDir [--skip <path>]...]\nUnexpected option ${process.argv[2]}: the first argument is the package directory.\n`,
	);
	process.exit(2);
}
const root = process.argv[2] ?? repoRoot;

const NON_ASCII = /[^\x00-\x7F]/;

/** Files or directories to check, relative to `root`. Every one must exist. */
let TARGETS = ['README.md', 'package.json', 'credentials', 'nodes'];
/** Paths not checked: the copies of shared/ (checked through shared/ itself), and --skip paths. */
const SKIP = new Set();
process.argv.slice(3).forEach((arg, index, rest) => {
	if (arg === '--skip' && rest[index + 1]) SKIP.add(join(root, rest[index + 1]));
});
if (process.argv[2] === undefined) {
	const packages = (await readdir(join(repoRoot, 'packages'), { withFileTypes: true }))
		.filter((entry) => entry.isDirectory())
		.map((entry) => join('packages', entry.name));
	TARGETS = [
		'README.md',
		'shared/nodes/shared',
		...packages.flatMap((dir) => [join(dir, 'README.md'), join(dir, 'package.json'), join(dir, 'nodes')]),
		// A package's own credentials.
		...packages
			.map((dir) => join(dir, 'credentials'))
			.filter((dir) => existsSync(join(repoRoot, dir))),
	];
	for (const dir of packages) {
		SKIP.add(join(repoRoot, dir, 'nodes', 'shared'));
	}
}

async function walk(dir) {
	const entries = await readdir(dir, { withFileTypes: true });
	const files = [];
	for (const entry of entries) {
		const fullPath = join(dir, entry.name);
		if (entry.isDirectory()) {
			if (SKIP.has(fullPath)) continue;
			files.push(...(await walk(fullPath)));
		} else if (entry.isFile() && !SKIP.has(fullPath) && /\.(ts|json|md)$/.test(entry.name)) {
			files.push(fullPath);
		}
	}
	return files;
}

/** Line and text of every non-ASCII character outside comments in a TypeScript file. */
function typeScriptViolations(file, text) {
	const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
	const found = [];
	const visit = (node) => {
		// JSDoc nodes are comments.
		if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) {
			return;
		}
		const children = node.getChildren(source);
		if (children.length === 0) {
			// A token: its text excludes leading trivia (comments and whitespace).
			const tokenText = node.getText(source);
			if (NON_ASCII.test(tokenText)) {
				const start = node.getStart(source);
				const { line } = source.getLineAndCharacterOfPosition(start);
				found.push({ line: line + 1, text: tokenText });
			}
			return;
		}
		for (const child of children) visit(child);
	};
	visit(source);
	return found;
}

function plainViolations(text) {
	const found = [];
	text.split('\n').forEach((line, index) => {
		if (NON_ASCII.test(line)) found.push({ line: index + 1, text: line.trim() });
	});
	return found;
}

const missing = [];
const files = [];
for (const target of TARGETS) {
	const fullPath = join(root, target);
	const info = await stat(fullPath).catch(() => undefined);
	if (!info) {
		missing.push(target);
	} else if (info.isDirectory()) {
		files.push(...(await walk(fullPath)));
	} else {
		files.push(fullPath);
	}
}

if (missing.length > 0) {
	process.stderr.write(`English-only verification failed. Missing targets: ${missing.join(', ')}\n`);
	process.exit(1);
}

const violations = [];
for (const file of files) {
	const text = await readFile(file, 'utf8');
	const found = file.endsWith('.ts') ? typeScriptViolations(file, text) : plainViolations(text);
	for (const violation of found) violations.push({ file: relative(root, file), ...violation });
}

if (violations.length > 0) {
	process.stderr.write(
		'English-only verification failed. Use plain ASCII in node UI, errors, codex files and the README:\n' +
			'https://docs.n8n.io/integrations/creating-nodes/build/reference/verification-guidelines/#use-english-language-only\n\n',
	);
	for (const violation of violations) {
		process.stderr.write(`${violation.file}:${violation.line}: ${violation.text}\n`);
	}
	process.exit(1);
}

process.stdout.write(`English-only verification passed (${files.length} files)\n`);
