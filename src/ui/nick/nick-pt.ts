import type { NickWords } from './words';

/** Portuguese nicknames, the animal first: "Raposa preguiçosa", "Gato preguiçoso". */
export const words: NickWords = {
    animals: 'Raposa:f,Coruja:f,Pinguim:m,Panda:m,Coala:m,Tartaruga:f,Ouriço:m,Baleia:f,Coelho:m,Lontra:f,Gato:m,Dragão:m,Urso:m,Leão:m,Tigre:m,Elefante:m,Girafa:f,Zebra:f,Golfinho:m,Lagarta:f,Polvo:m,Caranguejo:m,Abelha:f,Borboleta:f,Calamar:m,Caracol:m,Pato:m,Cisne:m,Flamingo:m,Papagaio:m,Esquilo:m,Guaxinim:m,Lhama:f,Pardal:m,Unicórnio:m,Bisão:m,Hamster:m,Ratinho:m,Bicho-preguiça:m,Canguru:m,Cervo:m,Lobo:m,Peixe:m,Crocodilo:m,Pavão:m,Lagartixa:f,Leopardo:m,Águia:f,Texugo:m,Dino:m'.split(','),
    adjectives: 'preguiçoso/preguiçosa,fofo/fofa,radiante,corajoso/corajosa,sábio/sábia,meigo/meiga,sonolento/sonolenta,feliz,humilde,alegre,aconchegante,calmo/calma,esperto/esperta,curioso/curiosa,sortudo/sortuda,sonhador/sonhadora,felpudo/felpuda,amigável,engraçado/engraçada,gentil,poderoso/poderosa,nobre,paciente,brincalhão/brincalhona,educado/educada,veloz,quieto/quieta,tímido/tímida,doce,minúsculo/minúscula,descolado/descolada,gracioso/graciosa,leal,faminto/faminta,orgulhoso/orgulhosa,saltitante,elegante,honesto/honesta,atarefado/atarefada,tagarela'.split(','),
    order: 'na',
    join: ' ',
    ui: {
        taken: '{k} de {n} levados',
        many: '{n} destinatários',
        one: '1 destinatário',
        least: 'pelo menos {n} destinatários',
        big: 'os maiores primeiro',
        order: 'na ordem em que foram levados',
        col: 'Destinatário',
        you: 'Você',
        reading: 'Lendo para onde foram alguns presentes…',
        riddle: 'Só aparecem os presentes por trás da sua resposta.',
    },
};
