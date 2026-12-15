import type { StoryWords } from '../../stories/format';

/** The eCash story's words in Japanese. */
export const words: StoryWords = {
    msPerChar: 250,
    replay: "もう一度見る",
    close: "閉じる",
    title: "eCash とは?",
    captions: [
        ["eCash は暗号資産の一つです。", "単位は XEC です。"],
        ["ウォレットにはあなただけの鍵が入っています。鍵を持つ人がお金を使えます。", "12 語のリカバリーフレーズ：失えばお金も失います。求めてくる人は詐欺師です。"],
        ["ウォレットから相手のウォレットへ、どこへでも直接送れます。", "間に銀行は入りません。ネットワーク手数料は毎回約 2 XEC です。"],
        ["ネットワークが取引を確定します。通常は数秒です。", "確定した取引は誰も取り消せません。宛先を間違えても同じです。"],
        ["あなたのウォレットの eCash は、あなたが持つあなたのお金です。"],
    ],
    end: "詳しくは e.cash で。",
    open: "e.cash を開く",
};
