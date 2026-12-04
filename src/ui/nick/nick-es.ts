import type { NickWords } from './words';

/** Spanish nicknames, the animal first: "Zorro perezoso", "Tortuga perezosa". */
export const words: NickWords = {
    animals: 'Zorro:m,Búho:m,Pingüino:m,Panda:m,Koala:m,Tortuga:f,Erizo:m,Ballena:f,Conejo:m,Nutria:f,Gato:m,Dragón:m,Oso:m,León:m,Tigre:m,Elefante:m,Jirafa:f,Cebra:f,Delfín:m,Oruga:f,Pulpo:m,Cangrejo:m,Abeja:f,Mariposa:f,Calamar:m,Caracol:m,Pato:m,Cisne:m,Flamenco:m,Loro:m,Ardilla:f,Mapache:m,Llama:f,Gorrión:m,Unicornio:m,Bisonte:m,Hámster:m,Ratón:m,Perezoso:m,Canguro:m,Ciervo:m,Lobo:m,Pez:m,Cocodrilo:m,Pavo real:m,Geco:m,Leopardo:m,Águila:f,Tejón:m,Dino:m'.split(','),
    adjectives: 'perezoso/perezosa,lindo/linda,radiante,valiente,sabio/sabia,apacible,dormilón/dormilona,feliz,humilde,alegre,calentito/calentita,tranquilo/tranquila,listo/lista,curioso/curiosa,afortunado/afortunada,soñador/soñadora,esponjoso/esponjosa,amigable,gracioso/graciosa,amable,poderoso/poderosa,noble,paciente,juguetón/juguetona,educado/educada,veloz,callado/callada,tímido/tímida,dulce,diminuto/diminuta,genial,airoso/airosa,leal,hambriento/hambrienta,orgulloso/orgullosa,saltarín/saltarina,elegante,honesto/honesta,atareado/atareada,parlanchín/parlanchina'.split(','),
    order: 'na',
    join: ' ',
    ui: {
        taken: '{k} de {n} recogidos',
        many: '{n} destinatarios',
        one: '1 destinatario',
        least: 'al menos {n} destinatarios',
        big: 'los mayores primero',
        order: 'en el orden en que se recogieron',
        col: 'Destinatario',
        you: 'Tú',
        reading: 'Leyendo adónde fueron algunos regalos…',
        riddle: 'Solo se muestran los regalos detrás de tu respuesta.',
    },
};
