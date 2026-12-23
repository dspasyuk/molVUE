// Copyright (c) 2026 Denis Spasyuk. MITNC-1.0 License.
//
// Categorical colour palettes — the first ten colours of each published set,
// transcribed from PyMOLish Studio's palette menu (an open PyMOL fork):
// PyMOL hands these out to new objects and chains, in order. 'classic' is
// not a palette here: it keeps molVUE's RCSB-like protein / nucleic palettes.

export const PALETTES = {
    vivid:      ['#00e676', '#40c4ff', '#ff4081', '#ffd740', '#b388ff', '#ff6e40', '#18ffff', '#69f0ae', '#e040fb', '#448aff'],
    deep:       ['#1565c0', '#c62828', '#2e7d32', '#6a1b9a', '#e65100', '#00838f', '#ad1457', '#283593', '#00695c', '#827717'],
    pastel:     ['#8fe3ef', '#a5e6a0', '#ff9e9e', '#9dbcff', '#fff09a', '#c9a8ff', '#ffc48a', '#8ff0cf', '#ffa8d8', '#d2f08c'],
    soft:       ['#6192c3', '#da6d6d', '#4e9d76', '#cd67cd', '#73994d', '#7f7fff', '#b28559', '#4d9a9a', '#d56aa0', '#4f9f4f'],
    // Okabe-Ito followed by Paul Tol's bright and muted sets.
    colorblind: ['#e69f00', '#56b4e9', '#009e73', '#f0e442', '#0072b2', '#d55e00', '#cc79a7', '#4477aa', '#228833', '#ccbb44'],
    nord:       ['#88c0d0', '#bf616a', '#a3be8c', '#ebcb8b', '#81a1c1', '#d08770', '#b48ead', '#5e81ac', '#feb2f3', '#598a7a'],
    dracula:    ['#8be9fd', '#50fa7b', '#ff79c6', '#f1fa8c', '#bd93f9', '#ffb86c', '#ff5555', '#9291d1', '#bcf005', '#faabb4'],
    catppuccin: ['#89b4fa', '#a6e3a1', '#f38ba8', '#f9e2af', '#cba6f7', '#fab387', '#94e2d5', '#f5c2e7', '#74c7ec', '#b4befe'],
    // The ten colours UCSF ChimeraX gives to models 1–10.
    chimerax:   ['#d2b48c', '#87ceeb', '#dda0dd', '#90ee90', '#fa8072', '#d3d3d3', '#ff1493', '#ffd700', '#1e90ff', '#800080'],
    halo:       ['#00f4d6', '#016afa', '#ff3d9a', '#00caff', '#ffd900', '#4300ff', '#9be800', '#ff4d4d', '#471396', '#1fd655'],
    neon:       ['#39ff14', '#ff10f0', '#00ffff', '#ffff33', '#ff5f1f', '#bc13fe', '#1f51ff', '#ff073a', '#ccff00', '#ff69b4'],
};

export const PALETTE_NAMES = Object.keys(PALETTES);