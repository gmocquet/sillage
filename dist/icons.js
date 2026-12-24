const shapes={
 browser:'<rect x="2" y="4" width="20" height="16" rx="3"/><path d="M2 9h20M6 6.5h.01M9 6.5h.01M10.5 12.5l4 2-4 2z" />',
 logout:'<path d="M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5M9 12h12m-5-5 5 5-5 5"/>',
 flag:'<path d="M5 21V4m0 1c5-5 9 3 15-1v10c-6 4-10-4-15 1"/>',
 library:'<path d="M3 4v16M8 4v16M13 5l4-1 4 15-4 1z"/>',
 spotify:'<circle cx="12" cy="12" r="11.8" fill="currentColor" stroke="none"/><g stroke="#101214"><path d="M5.2 8.6c4.4-1.3 9.65-1 13.55 1.16" stroke-width="2.15"/><path d="M6.1 12.22c3.7-1.1 8.1-.85 11.46 1.08" stroke-width="1.85"/><path d="M6.87 15.58c3.03-.9 6.72-.83 9.73.86" stroke-width="1.6"/></g>',
 down:'<path d="m6 9 6 6 6-6"/>',
 play:'<path fill="currentColor" stroke="none" d="M5.1 4.65Q5.1 1.4 8 3.13l12 7.24q2.76 1.63 0 3.26L8 20.87q-2.9 1.73-2.9-1.52Z"/>',
 pause:'<rect x="5" y="3" width="5.1" height="18" rx="1.35" fill="currentColor" stroke="none"/><rect x="13.9" y="3" width="5.1" height="18" rx="1.35" fill="currentColor" stroke="none"/>',
 next:'<path fill="currentColor" stroke="none" d="M4 5.57Q4 3.2 6.3 4.57l9.98 6.1q1.97 1.32 0 2.66l-9.98 6.1Q4 20.8 4 18.43Z"/><path stroke-width="3" d="M19 5.4v13.2"/>',
 shuffle:'<path d="M3 6h2.5c5.9 0 6.7 12 13 12H21m-3.5-3.5L21 18l-3.5 3.5M3 18h2.5c1.9 0 3.3-1.3 4.6-3.3m3.7-5.5C15.3 7 16.4 6 18.5 6H21m-3.5-3.5L21 6l-3.5 3.5"/>',
 repeat:'<path d="m14 2 3.6 3.6L14 9.2M3 14v-4a4.4 4.4 0 0 1 4.4-4.4h10.2M10 22l-3.6-3.6 3.6-3.6M21 10v4a4.4 4.4 0 0 1-4.4 4.4H6.4"/>',
 volume:'<path d="M11 4 6 8H2.5v8H6l5 4zm4.4 4a6.1 6.1 0 0 1 0 8m3.1-11.2a10.7 10.7 0 0 1 0 14.4"/>',
 muted:'<path d="M11 4 6 8H2.5v8H6l5 4zm5 5 6 6m-6 0 6-6"/>',
 queue:'<path d="M3 5h17M3 11h10M3 17h7"/><path d="m16 13 6 4-6 4z" fill="currentColor" stroke-width="1.5"/>',
 search:'<circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5"/>',
 history:'<path d="M3 4v5h5M3.3 8a9.3 9.3 0 1 1 .3 8.9M12 7v5l3 2"/>',
 more:'<g stroke="none" fill="currentColor"><circle cx="4.3" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19.7" cy="12" r="1.8"/></g>',
 close:'<path d="m6 6 12 12M6 18 18 6"/>',
 device:'<rect x="3" y="3" width="13" height="18" rx="2"/><circle cx="9.5" cy="14" r="3.3"/><path d="M9.5 7h.01M20 6h1v12h-1"/>',
 info:'<circle cx="12" cy="12" r="9.5"/><path d="M12 11v5m0-9h.01"/>',
 check:'<path d="m4 12 5 5L20 6"/>',
 refresh:'<path d="M21 4v6h-6M3 20v-6h6M20.5 9.6a8.8 8.8 0 0 0-16-2M3.5 14.4a8.8 8.8 0 0 0 16 2"/>',
 settings:'<path d="M3 6h11m4 0h3M3 18h3m4 0h11M3 12h5m4 0h9"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="8" cy="18" r="2"/>'
}
shapes.prev='<g transform="translate(24 0) scale(-1 1)">'+shapes.next+'</g>'
export function icon(name){
 return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+shapes[name]+'</svg>'
}
export function setIcon(el,name,label) {
 if (el.dataset.icon!==name || !el.firstChild){el.innerHTML=icon(name);el.dataset.icon=name}
 if (label){el.ariaLabel=label;el.title=label}
}
