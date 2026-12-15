import type { StoryWords } from '../../stories/format';

/** The eCash story's words in German. */
export const words: StoryWords = {
    msPerChar: 85,
    replay: "Noch einmal",
    close: "Schließen",
    title: "Was ist eCash?",
    captions: [
        ["eCash ist eine Kryptowährung.", "Ihre Einheit ist XEC."],
        ["Ein Wallet hält Schlüssel, die nur dir gehören. Wer die Schlüssel hält, kann ausgeben.", "Die 12 Wiederherstellungswörter: weg heißt Geld weg. Wer danach fragt, betrügt."],
        ["Von deinem Wallet sendest du direkt an das Wallet eines anderen, überallhin.", "Keine Bank steht dazwischen. Die Netzwerkgebühr ist etwa 2 XEC pro Überweisung."],
        ["Das Netzwerk macht die Transaktion endgültig, meist in ein paar Sekunden.", "Dann kann niemand sie rückgängig machen, auch nicht bei falscher Adresse."],
        ["eCash in deinem Wallet ist dein Geld, von dir selbst verwahrt."],
    ],
    end: "Mehr dazu auf e.cash.",
    open: "e.cash öffnen",
};
