// Statistikat (Vercel Web Analytics, pa librari shtesë dhe pa cookies).
// Vizitat numërohen vetë nga skripti në app/layout.jsx; këtu shënohen klikimet e rëndësishme.
// Klikimet ("ngjarjet") shfaqen në panelin e Vercel vetëm me planin Pro; në planin falas injorohen pa gabim.
export function ngjarje(emri, te_dhena) {
  if (typeof window === 'undefined' || typeof window.va !== 'function') return;
  try { window.va('event', { name: emri, data: te_dhena || {} }); } catch (e) { /* statistika nuk duhet ta prishë faqen */ }
}
