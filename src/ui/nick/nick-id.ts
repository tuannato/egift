import type { NickWords } from './words';

/** Indonesian nicknames, the animal first: "Rubah Malas". */
export const words: NickWords = {
    animals: 'Rubah,Burung Hantu,Penguin,Panda,Koala,Kura-kura,Landak,Paus,Kelinci,Berang-berang,Kucing,Naga,Beruang,Singa,Harimau,Gajah,Jerapah,Zebra,Lumba-lumba,Ulat,Gurita,Kepiting,Lebah,Kupu-kupu,Cumi-cumi,Siput,Bebek,Angsa,Flamingo,Burung Beo,Tupai,Rakun,Llama,Burung Pipit,Unicorn,Bison,Hamster,Tikus,Kukang,Kanguru,Rusa,Serigala,Ikan,Buaya,Merak,Cicak,Macan Tutul,Elang,Luak,Dino'.split(','),
    adjectives: 'Malas,Imut,Cerah,Berani,Bijak,Lembut,Mengantuk,Bahagia,Rendah Hati,Riang,Hangat,Tenang,Cerdik,Penasaran,Beruntung,Melamun,Berbulu,Ramah,Lucu,Baik Hati,Perkasa,Mulia,Sabar,Suka Main,Sopan,Gesit,Pendiam,Pemalu,Manis,Mungil,Keren,Anggun,Setia,Lapar,Bangga,Lincah,Elegan,Jujur,Sibuk,Suka Ngobrol'.split(','),
    order: 'na',
    join: ' ',
    ui: {
        taken: '{k} dari {n} diambil',
        many: '{n} penerima',
        one: '1 penerima',
        least: 'setidaknya {n} penerima',
        big: 'terbesar dulu',
        order: 'menurut urutan diambil',
        col: 'Penerima',
        you: 'Anda',
        reading: 'Membaca ke mana beberapa hadiah pergi…',
        riddle: 'Hanya hadiah di balik jawaban Anda yang ditampilkan.',
    },
};
