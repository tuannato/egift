import type { NickWords } from './words';

/** French nicknames, the animal first: "Renard paresseux", "Chouette paresseuse". */
export const words: NickWords = {
    animals: 'Renard:m,Chouette:f,Manchot:m,Panda:m,Koala:m,Tortue:f,Hérisson:m,Baleine:f,Lapin:m,Loutre:f,Chat:m,Dragon:m,Ours:m,Lion:m,Tigre:m,Éléphant:m,Girafe:f,Zèbre:m,Dauphin:m,Chenille:f,Pieuvre:f,Crabe:m,Abeille:f,Papillon:m,Calmar:m,Escargot:m,Canard:m,Cygne:m,Flamant:m,Perroquet:m,Écureuil:m,Raton laveur:m,Lama:m,Moineau:m,Licorne:f,Bison:m,Hamster:m,Souris:f,Paresseux:m,Kangourou:m,Cerf:m,Loup:m,Poisson:m,Crocodile:m,Paon:m,Gecko:m,Léopard:m,Aigle:m,Blaireau:m,Dino:m'.split(','),
    adjectives: 'paresseux/paresseuse,mignon/mignonne,radieux/radieuse,courageux/courageuse,sage,tout doux/toute douce,ensommeillé/ensommeillée,heureux/heureuse,modeste,joyeux/joyeuse,douillet/douillette,calme,futé/futée,curieux/curieuse,chanceux/chanceuse,rêveur/rêveuse,duveteux/duveteuse,amical/amicale,rigolo/rigolote,gentil/gentille,puissant/puissante,noble,patient/patiente,joueur/joueuse,poli/polie,rapide,discret/discrète,timide,tendre,minuscule,cool,gracieux/gracieuse,fidèle,affamé/affamée,fier/fière,bondissant/bondissante,élégant/élégante,honnête,affairé/affairée,bavard/bavarde'.split(','),
    order: 'na',
    join: ' ',
    ui: {
        taken: '{k} sur {n} récupérés',
        many: '{n} destinataires',
        one: '1 destinataire',
        least: 'au moins {n} destinataires',
        big: 'les plus gros d’abord',
        order: 'dans l’ordre de récupération',
        col: 'Destinataire',
        you: 'Vous',
        reading: 'Lecture de la destination de quelques cadeaux…',
        riddle: 'Seuls les cadeaux derrière votre réponse sont montrés.',
    },
};
