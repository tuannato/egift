import type { NickWords } from './words';

/** English nicknames: "Lazy Fox". */
export const words: NickWords = {
    animals: 'Fox,Owl,Penguin,Panda,Koala,Turtle,Hedgehog,Whale,Rabbit,Otter,Cat,Dragon,Bear,Lion,Tiger,Elephant,Giraffe,Zebra,Dolphin,Caterpillar,Octopus,Crab,Bee,Butterfly,Squid,Snail,Duck,Swan,Flamingo,Parrot,Squirrel,Raccoon,Llama,Sparrow,Unicorn,Bison,Hamster,Mouse,Sloth,Kangaroo,Deer,Wolf,Fish,Crocodile,Peacock,Gecko,Leopard,Eagle,Badger,Dino'.split(','),
    adjectives: 'Lazy,Cute,Sunny,Brave,Wise,Gentle,Sleepy,Happy,Humble,Jolly,Cozy,Calm,Clever,Curious,Lucky,Dreamy,Fluffy,Friendly,Funny,Kind,Mighty,Noble,Patient,Playful,Polite,Quick,Quiet,Shy,Sweet,Tiny,Cool,Graceful,Loyal,Hungry,Proud,Bouncy,Elegant,Honest,Busy,Chatty'.split(','),
    order: 'an',
    join: ' ',
    ui: {
        taken: '{k} of {n} taken',
        many: '{n} receivers',
        one: '1 receiver',
        least: 'at least {n} receivers',
        big: 'largest first',
        order: 'in the order taken',
        col: 'Receiver',
        you: 'You',
        reading: 'Reading where some gifts went…',
        riddle: 'Only the gifts behind your answer are shown.',
    },
};
