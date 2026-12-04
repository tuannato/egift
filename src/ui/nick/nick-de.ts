import type { NickWords } from './words';

/** German nicknames: "Fauler Fuchs", "Faule Eule", "Sanftes Kaninchen" (the strong forms, without an article). */
export const words: NickWords = {
    animals: 'Fuchs:m,Eule:f,Pinguin:m,Panda:m,Koala:m,Schildkröte:f,Igel:m,Wal:m,Kaninchen:n,Otter:m,Katze:f,Drache:m,Bär:m,Löwe:m,Tiger:m,Elefant:m,Giraffe:f,Zebra:n,Delfin:m,Raupe:f,Krake:m,Krabbe:f,Biene:f,Schmetterling:m,Kalmar:m,Schnecke:f,Ente:f,Schwan:m,Flamingo:m,Papagei:m,Eichhörnchen:n,Waschbär:m,Lama:n,Spatz:m,Einhorn:n,Bison:m,Hamster:m,Maus:f,Faultier:n,Känguru:n,Hirsch:m,Wolf:m,Fisch:m,Krokodil:n,Pfau:m,Gecko:m,Leopard:m,Adler:m,Dachs:m,Dino:m'.split(','),
    // Each stem takes -er, -e, -es (m, f, n).
    adjectives: 'Faul,Niedlich,Sonnig,Mutig,Weis,Sanft,Schläfrig,Heiter,Bescheiden,Fröhlich,Gemütlich,Ruhig,Klug,Neugierig,Glücklich,Verträumt,Flauschig,Freundlich,Lustig,Gütig,Mächtig,Edl,Geduldig,Verspielt,Höflich,Flink,Still,Schüchtern,Süß,Winzig,Cool,Anmutig,Treu,Hungrig,Stolz,Hüpfend,Elegant,Ehrlich,Fleißig,Gesprächig'
        .split(',')
        .map(s => `${s}er/${s}e/${s}es`),
    order: 'an',
    join: ' ',
    ui: {
        taken: '{k} von {n} abgeholt',
        many: '{n} Empfänger',
        one: '1 Empfänger',
        least: 'mindestens {n} Empfänger',
        big: 'größte zuerst',
        order: 'in der Reihenfolge des Abholens',
        col: 'Empfänger',
        you: 'Du',
        reading: 'Wird gelesen, wohin einige Geschenke gingen …',
        riddle: 'Gezeigt werden nur die Geschenke hinter deiner Antwort.',
    },
};
