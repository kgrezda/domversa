// Brendësitë 3D të gatshme, sipas llojit të banesës (kolona opsionale "Lloji" në tabelë, p.sh. E1).
// Çdo lloj ka një skedar plani (public/interior/<lloji>.json, nga plani PDF) dhe, nëse ka, teksturën e dyshemesë.
export const INTERIORS = {
  E1: { name: 'tipi E1', url: '/interior/e1.json', tex: '/interior/e1-dysheme.jpg', alpha: '/interior/e1-alfa.png' },
};

// Në pilot tabela ende nuk e ka kolonën "Lloji": listimet pa lloj marrin brendësinë E1 si provë.
// Kur shtohen llojet e tjera, çdo rresht me "Lloji" të ndryshëm nga ai që ka brendësi merr mesazhin "ende nuk është shtuar".
export const PILOT_DEFAULT = 'E1';

export const interiorFor = (lloji) => INTERIORS[String(lloji || PILOT_DEFAULT).trim().toUpperCase()] || null;
