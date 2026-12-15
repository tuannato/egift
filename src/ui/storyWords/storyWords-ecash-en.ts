import type { StoryWords } from '../../stories/format';

/** The eCash story's words in English. */
export const words: StoryWords = {
    msPerChar: 85,
    replay: "Play again",
    close: "Close",
    title: "What is eCash?",
    captions: [
        ["eCash is a cryptocurrency.", "Its unit is XEC."],
        ["A wallet holds keys that are yours alone. Whoever holds the keys can spend.", "A wallet's 12 recovery words: lose them, lose the money. Anyone who asks is a scammer."],
        ["From your wallet, you send straight to someone else's wallet, anywhere.", "No bank stands in between. The network fee is about 2 XEC each time."],
        ["The network makes the transaction final, usually in a few seconds.", "Once final, nobody can reverse it, not even if it went to the wrong address."],
        ["eCash in your wallet is your money, held by you."],
    ],
    end: "Learn more at e.cash.",
    open: "Open e.cash",
};
