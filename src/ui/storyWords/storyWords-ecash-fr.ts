import type { StoryWords } from '../../stories/format';

/** The eCash story's words in French. */
export const words: StoryWords = {
    msPerChar: 85,
    replay: "Revoir",
    close: "Fermer",
    title: "Qu'est-ce qu'eCash ?",
    captions: [
        ["eCash est une cryptomonnaie.", "Son unité est le XEC."],
        ["Le portefeuille garde vos propres clés. Qui détient les clés peut dépenser.", "Les 12 mots de récupération : les perdre, c'est perdre l'argent. Qui les demande escroque."],
        ["Depuis votre portefeuille, vous envoyez droit au portefeuille d'un autre, où qu'il soit.", "Aucune banque au milieu. Les frais de réseau sont d'environ 2 XEC par envoi."],
        ["Le réseau rend la transaction définitive, en général en quelques secondes.", "Ensuite, personne ne peut l'annuler, même en cas d'erreur d'adresse."],
        ["L'eCash de votre portefeuille est votre argent, gardé par vous."],
    ],
    end: "En savoir plus sur e.cash.",
    open: "Ouvrir e.cash",
};
