// Katalogu i produkteve TRADE (PROVË). Çdo produkt është një model GLB në shkallë reale (metra).
// Kur të ketë databazë (Supabase), këto rreshta vijnë nga tabela e produkteve; fushat mbeten të njëjta.
//   id       – shfaqet në link: ?produkt=<id>
//   kompania – emri i firmës që e ka listuar (te "Kompania X")
//   dim      – përmasat e deklaruara nga firma, në metra: gjerësia, thellësia, lartësia. Platforma i krahason me modelin.
export const PRODUKTET = [
  {
    id: 'sheen-chair',
    emri: 'Kolltuk druri me pëlhurë',
    kompania: 'Kompania X (model provë)',
    url: '/produkte/sheen-chair.glb',
    dim: [0.83, 0.57, 0.69],
    kredit: 'Modeli: "Sheen Chair", Wayfair LLC / Eric Chadwick, licencë CC0 (Khronos glTF Sample Assets). Vetëm për provë.',
  },
];

export const produktMeId = (id) => PRODUKTET.find((p) => p.id === id) || null;
