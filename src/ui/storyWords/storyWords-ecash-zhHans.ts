import type { StoryWords } from '../../stories/format';

/** The eCash story's words in Simplified Chinese. */
export const words: StoryWords = {
    msPerChar: 140,
    replay: "重新播放",
    close: "关闭",
    title: "eCash 是什么？",
    captions: [
        ["eCash 是一种加密货币。", "它的单位是 XEC。"],
        ["钱包保管只属于你的密钥。谁持有密钥，谁就能花钱。", "12 个助记词：丢了就等于丢了钱；谁来索要，谁就是骗子。"],
        ["从你的钱包，可以直接发送到别人的钱包，无论对方在哪里。", "中间没有银行。网络手续费每次约 2 XEC。"],
        ["网络会最终确认交易，通常只需几秒。", "一经确认，谁也无法撤销，即使发错了地址。"],
        ["你钱包里的 eCash 就是你的钱，由你自己保管。"],
    ],
    end: "在 e.cash 了解更多。",
    open: "打开 e.cash",
};
