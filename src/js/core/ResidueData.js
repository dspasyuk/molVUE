// Residue-name → one-letter-code table for sequence readout (fragment
// selection in cartoon mode). Keys are the deposited 3-letter residue names
// (upper-cased): the 20 standard amino acids, common modified residues, and
// the nucleotide residues so DNA/RNA cartoon selections read as sequences too.

const ONE_LETTER = {
    // standard amino acids
    ALA: 'A', ARG: 'R', ASN: 'N', ASP: 'D', CYS: 'C', GLN: 'Q', GLU: 'E',
    GLY: 'G', HIS: 'H', ILE: 'I', LEU: 'L', LYS: 'K', MET: 'M', PHE: 'F',
    PRO: 'P', SER: 'S', THR: 'T', TRP: 'W', TYR: 'Y', VAL: 'V',
    // common modified / selenomethionine variants
    MSE: 'M', SEC: 'U', PYL: 'O', HYP: 'P', SEP: 'S', TPO: 'T', PTR: 'Y',
    CSO: 'C', CME: 'C', MLY: 'K', MLZ: 'K', ACE: '-', NME: '-',
    // nucleotides (DNA prefix D-, RNA plain; inosine reads as I)
    A: 'A', C: 'C', G: 'G', U: 'U', T: 'T', I: 'I',
    DA: 'A', DC: 'C', DG: 'G', DT: 'T', DI: 'I', DU: 'U',
};

/**
 * One-letter code for a deposited residue name; 'X' for anything unknown
 * (the IUPAC ambiguity code for an unassigned residue).
 * @param {string} resName 3-letter (or nucleotide) residue name
 */
export function residueOneLetter(resName) {
    return ONE_LETTER[(resName || '').trim().toUpperCase()] || 'X';
}

/** True when the atom carries residue identity (protein / nucleic cartoon). */
export function hasResidueIdentity(atom) {
    return !!(atom && (atom.resName || atom.resSeq));
}