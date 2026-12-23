// Headless 3BEP render for visual inspection of the DNA cartoon.
// Run with: node tests/render-3bep.js
import { readFileSync, writeFileSync } from 'node:fs';
import { MolVue } from '../src/js/MolVue.js';

const pdb = readFileSync('/tmp/opencode/3bep.pdb', 'utf8');

// --- Full structure, ribbon (cartoon) representation ------------------------
{
    const mv = new MolVue({ width: 1400, height: 1000 });
    mv.load(pdb);
    mv.setStyle({ representation: 'ribbon', showLabels: 'none', showADPs: false });
    writeFileSync('/tmp/opencode/mol4-3bep-full.svg', mv.render());
    console.log('wrote mol4-3bep-full.svg');
}

// --- DNA-only (chains C, D) so the base plates are easy to inspect ----------
{
    const mv = new MolVue({ width: 1200, height: 900 });
    mv.load(pdb);
    mv.structure.atoms = mv.structure.atoms.filter(a => a.chain === 'C' || a.chain === 'D');
    mv.setStyle({ representation: 'ribbon', showLabels: 'none', showADPs: false });
    mv.fitView();
    writeFileSync('/tmp/opencode/mol4-3bep-dna.svg', mv.render());
    console.log('wrote mol4-3bep-dna.svg');
}