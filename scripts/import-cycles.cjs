#!/usr/bin/env node
// Import cycles in src/: which edges are type-only, which carry values.
const ts = require('typescript'), path = require('path'), fs = require('fs');
const root = process.argv[2] || process.cwd();
const files = []; (function walk(d){ for (const n of fs.readdirSync(d)) { const p = path.join(d,n); if (fs.statSync(p).isDirectory()) walk(p); else if (p.endsWith('.ts') && !p.endsWith('.d.ts')) files.push(p); } })(path.join(root,'src'));
const edges = new Map(); // file -> Map(dep -> 'value'|'type')
for (const f of files) {
  const sf = ts.createSourceFile(f, fs.readFileSync(f,'utf8'), ts.ScriptTarget.Latest, true);
  const m = new Map();
  sf.forEachChild(n => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) {
      const spec = n.moduleSpecifier.text; if (!spec.startsWith('.')) return;
      let t = path.resolve(path.dirname(f), spec); if (fs.existsSync(t + '.ts')) t += '.ts'; else if (fs.existsSync(path.join(t,'index.ts'))) t = path.join(t,'index.ts'); else return;
      let typeOnly = false;
      if (ts.isImportDeclaration(n)) { const c = n.importClause; typeOnly = !!c && (c.isTypeOnly || (!c.name && c.namedBindings && ts.isNamedImports(c.namedBindings) && c.namedBindings.elements.length > 0 && c.namedBindings.elements.every(e => e.isTypeOnly))); }
      else typeOnly = n.isTypeOnly;
      const prev = m.get(t); m.set(t, prev === 'value' || !typeOnly ? 'value' : 'type');
    }
  });
  edges.set(f, m);
}
// Tarjan SCC
let idx = 0; const st = [], on = new Set(), I = new Map(), L = new Map(), sccs = [];
function sc(v){ I.set(v,idx); L.set(v,idx); idx++; st.push(v); on.add(v); for (const w of (edges.get(v)||new Map()).keys()) { if (!I.has(w)) { sc(w); L.set(v, Math.min(L.get(v), L.get(w))); } else if (on.has(w)) L.set(v, Math.min(L.get(v), I.get(w))); } if (L.get(v) === I.get(v)) { const c = []; let w; do { w = st.pop(); on.delete(w); c.push(w); } while (w !== v); if (c.length > 1) sccs.push(c); } }
for (const f of files) if (!I.has(f)) sc(f);
const rel = p => path.relative(path.join(root,'src'), p);
// elementary 2-cycles and the edges inside each SCC
for (const c of sccs) {
  const set = new Set(c);
  console.log('SCC', c.length, c.map(rel).join(', '));
  for (const a of c) for (const [b, k] of edges.get(a)) if (set.has(b)) console.log('   ', k.padEnd(5), rel(a), '->', rel(b));
}
