/** What the screens after a gift is made asked for and said, per case: recorded by `madeOffer.test.ts` (RECORD_MADE_OFFER=1). */
export const RECORDED: Readonly<Record<string, { fund: string[]; lines: string[]; asked: string[]; after: string[]; later: string[] }>> = {
    "one free": {
        "fund": [
            "https://cashtab.com/#/send?bip21=ecash:qptnnmwj5fc86q2hsypnrlkcwcyglg59dcs44wtdxj?amount=88.88",
            "https://pay.e.cash/?bip21=ecash:qptnnmwj5fc86q2hsypnrlkcwcyglg59dcs44wtdxj?amount=88.88"
        ],
        "lines": [],
        "asked": [],
        "after": [],
        "later": []
    },
    "one default priced": {
        "fund": [
            "https://cashtab.com/#/send?bip21=ecash:qptnnmwj5fc86q2hsypnrlkcwcyglg59dcs44wtdxj?amount=88.88",
            "https://pay.e.cash/?bip21=ecash:qptnnmwj5fc86q2hsypnrlkcwcyglg59dcs44wtdxj?amount=88.88"
        ],
        "lines": [],
        "asked": [],
        "after": [],
        "later": []
    },
    "one paid table": {
        "fund": [
            "https://cashtab.com/#/send?bip21=ecash:qptnnmwj5fc86q2hsypnrlkcwcyglg59dcs44wtdxj?amount=88.88&op_return_raw=0445474946020010087061706572626167145739edd2a2707d0157810331fed876088fa2856e&addr=ecash:qr38yephwnwfv5pp0r6w7hxcp25607keg5uratxner&amount=5000.00",
            "https://pay.e.cash/?bip21=ecash:qptnnmwj5fc86q2hsypnrlkcwcyglg59dcs44wtdxj?amount=88.88&op_return_raw=0445474946020010087061706572626167145739edd2a2707d0157810331fed876088fa2856e&addr=ecash:qr38yephwnwfv5pp0r6w7hxcp25607keg5uratxner&amount=5000.00",
            "https://pay.e.cash/?bip21=ecash:qptnnmwj5fc86q2hsypnrlkcwcyglg59dcs44wtdxj?amount=5.46&op_return_raw=0445474946020010087061706572626167145739edd2a2707d0157810331fed876088fa2856e&addr=ecash:qr38yephwnwfv5pp0r6w7hxcp25607keg5uratxner&amount=5000.00"
        ],
        "lines": [
            "Paying for the wrapperThe Paper bag wrapper costs 5,000 XEC, paid to eGift Studio in the same transaction that funds the gift.Wallets other than Cashtab may leave the wrapper payment out. The gift is still funded then; it just shows the default wrapper.Pay for the wrapper nowOpen the Cashtab app (Android)",
            "Your wallet will send 5,088.88 XEC in total, in one transaction: 88.88 XEC into the gift and 5,000 XEC for the wrapper."
        ],
        "asked": [
            "paperbag@500000"
        ],
        "after": [
            "No payment for the wrapper was seen. Whoever opens the link sees the default wrapper; the gift opens as usual."
        ],
        "later": [
            "https://cashtab.com/#/send?bip21=ecash:qptnnmwj5fc86q2hsypnrlkcwcyglg59dcs44wtdxj?amount=5.46&op_return_raw=0445474946020010087061706572626167145739edd2a2707d0157810331fed876088fa2856e&addr=ecash:qr38yephwnwfv5pp0r6w7hxcp25607keg5uratxner&amount=5000.00"
        ]
    },
    "one paid dev": {
        "fund": [
            "https://cashtab.com/#/send?bip21=ecash:qptnnmwj5fc86q2hsypnrlkcwcyglg59dcs44wtdxj?amount=88.88&op_return_raw=0445474946020010056d65636861145739edd2a2707d0157810331fed876088fa2856e&addr=ecash:qzxkp3k3tzp5f6jxa7anuq7a39rhqx5uyc4zpyzdkx&amount=700.00",
            "https://pay.e.cash/?bip21=ecash:qptnnmwj5fc86q2hsypnrlkcwcyglg59dcs44wtdxj?amount=88.88&op_return_raw=0445474946020010056d65636861145739edd2a2707d0157810331fed876088fa2856e&addr=ecash:qzxkp3k3tzp5f6jxa7anuq7a39rhqx5uyc4zpyzdkx&amount=700.00",
            "https://pay.e.cash/?bip21=ecash:qptnnmwj5fc86q2hsypnrlkcwcyglg59dcs44wtdxj?amount=5.46&op_return_raw=0445474946020010056d65636861145739edd2a2707d0157810331fed876088fa2856e&addr=ecash:qzxkp3k3tzp5f6jxa7anuq7a39rhqx5uyc4zpyzdkx&amount=700.00"
        ],
        "lines": [
            "Paying for the wrapperThe Mecha capsule wrapper costs 700 XEC, paid to eGift Studio in the same transaction that funds the gift.Wallets other than Cashtab may leave the wrapper payment out. The gift is still funded then; it just shows the default wrapper.Pay for the wrapper nowOpen the Cashtab app (Android)",
            "Your wallet will send 788.88 XEC in total, in one transaction: 88.88 XEC into the gift and 700 XEC for the wrapper."
        ],
        "asked": [
            "mecha@70000"
        ],
        "after": [
            "No payment for the wrapper was seen. Whoever opens the link sees the default wrapper; the gift opens as usual."
        ],
        "later": [
            "https://cashtab.com/#/send?bip21=ecash:qptnnmwj5fc86q2hsypnrlkcwcyglg59dcs44wtdxj?amount=5.46&op_return_raw=0445474946020010056d65636861145739edd2a2707d0157810331fed876088fa2856e&addr=ecash:qzxkp3k3tzp5f6jxa7anuq7a39rhqx5uyc4zpyzdkx&amount=700.00"
        ]
    },
    "one licensed": {
        "fund": [
            "https://cashtab.com/#/send?bip21=ecash:qptnnmwj5fc86q2hsypnrlkcwcyglg59dcs44wtdxj?amount=88.88&op_return_raw=0445474946020010056d65636861145739edd2a2707d0157810331fed876088fa2856e&addr=ecash:qzxkp3k3tzp5f6jxa7anuq7a39rhqx5uyc4zpyzdkx&amount=900.00",
            "https://pay.e.cash/?bip21=ecash:qptnnmwj5fc86q2hsypnrlkcwcyglg59dcs44wtdxj?amount=88.88&op_return_raw=0445474946020010056d65636861145739edd2a2707d0157810331fed876088fa2856e&addr=ecash:qzxkp3k3tzp5f6jxa7anuq7a39rhqx5uyc4zpyzdkx&amount=900.00",
            "https://pay.e.cash/?bip21=ecash:qptnnmwj5fc86q2hsypnrlkcwcyglg59dcs44wtdxj?amount=5.46&op_return_raw=0445474946020010056d65636861145739edd2a2707d0157810331fed876088fa2856e&addr=ecash:qzxkp3k3tzp5f6jxa7anuq7a39rhqx5uyc4zpyzdkx&amount=900.00"
        ],
        "lines": [
            "Paying for the wrapperThe Mecha capsule wrapper costs 900 XEC, paid to eGift Studio in the same transaction that funds the gift.Wallets other than Cashtab may leave the wrapper payment out. The gift is still funded then; it just shows the default wrapper.Pay 900 XEC this timeI own this wrapperFund the gift from the very wallet that holds the right to use this wrapper. If your wallet uses many addresses the page may not recognise it; the gift then shows the default wrapper and you can still pay for the wrapper afterwards.Buy the right to use this wrapperPay for the wrapper nowOpen the Cashtab app (Android)",
            "Your wallet will send 988.88 XEC in total, in one transaction: 88.88 XEC into the gift and 900 XEC for the wrapper.",
            "Pay 900 XEC this time",
            "I own this wrapper",
            "Buy the right to use this wrapper"
        ],
        "asked": [
            "mecha@90000"
        ],
        "after": [
            "No payment for the wrapper was seen. Whoever opens the link sees the default wrapper; the gift opens as usual."
        ],
        "later": [
            "https://cashtab.com/#/send?bip21=ecash:qptnnmwj5fc86q2hsypnrlkcwcyglg59dcs44wtdxj?amount=5.46&op_return_raw=0445474946020010056d65636861145739edd2a2707d0157810331fed876088fa2856e&addr=ecash:qzxkp3k3tzp5f6jxa7anuq7a39rhqx5uyc4zpyzdkx&amount=900.00"
        ]
    },
    "one unknown": {
        "fund": [
            "https://cashtab.com/#/send?bip21=ecash:qptnnmwj5fc86q2hsypnrlkcwcyglg59dcs44wtdxj?amount=88.88",
            "https://pay.e.cash/?bip21=ecash:qptnnmwj5fc86q2hsypnrlkcwcyglg59dcs44wtdxj?amount=88.88"
        ],
        "lines": [],
        "asked": [],
        "after": [],
        "later": []
    },
    "links free": {
        "fund": [
            "https://cashtab.com/#/send?bip21=ecash:qqyn5v0ktaf8u5jvna0v3h33nvwqx64vnc72edpuqt?amount=20.00&addr=ecash:qzzlhwyf94vd0qrsgwguwje0fml44lfpwuxa5pvapa&amount=21.00"
        ],
        "lines": [
            "",
            "One file opens any gift from its link without this site. It is for later; you do not need it now. Keep it where you keep the link.",
            "One kind of token for each payment. An NFT is one of a kind: it cannot be sent to several gifts.",
            "With a token the network fee for taking it home rises to about 4.28 XEC, so the recipient gets less XEC than worked out above.",
            "Package qqyn…puqt⧉",
            "Package qzzl…vapa⧉",
            "",
            "2 links are 2 gifts: whoever has a link can take that gift. The file has no password: whoever opens it can take every gift in it.",
            "Keep this tab open until it says “Funded”. After a reload the funding buttons here are gone; from then on you can only open the gift link to look.",
            "Your wallet was already opened with this payment. Sending it twice funds every gift twice.",
            "Nothing is saved. If this tab closes or reloads, every gift you fund is lost for good.",
            "This card holds the gift itself. A saved picture sits in the phone's photo library and its backups; whoever can see the picture can take the gift.",
            "This card holds the gift itself. A saved picture sits in the phone's photo library and its backups; whoever can see the picture can take the gift."
        ],
        "asked": [],
        "after": [
            ""
        ],
        "later": []
    },
    "links paid table": {
        "fund": [
            "https://cashtab.com/#/send?bip21=ecash:qqyn5v0ktaf8u5jvna0v3h33nvwqx64vnc72edpuqt?amount=20.00&op_return_raw=044547494602001108706170657262616714093a31f65f527e524c9f5ec8de319b1c036aac9e1485fbb8892d58d780704391c74b2f4eff5afd2177&addr=ecash:qzzlhwyf94vd0qrsgwguwje0fml44lfpwuxa5pvapa&amount=21.00&addr=ecash:qr38yephwnwfv5pp0r6w7hxcp25607keg5uratxner&amount=5000.00"
        ],
        "lines": [
            "41 XEC of gifts and 5,000 XEC for the wrapper, paid once.",
            "",
            "One file opens any gift from its link without this site. It is for later; you do not need it now. Keep it where you keep the link.",
            "One kind of token for each payment. An NFT is one of a kind: it cannot be sent to several gifts.",
            "With a token the network fee for taking it home rises to about 4.28 XEC, so the recipient gets less XEC than worked out above.",
            "Package qqyn…puqt⧉",
            "Package qzzl…vapa⧉",
            "",
            "2 links are 2 gifts: whoever has a link can take that gift. The file has no password: whoever opens it can take every gift in it.",
            "Keep this tab open until it says “Funded”. After a reload the funding buttons here are gone; from then on you can only open the gift link to look.",
            "Your wallet was already opened with this payment. Sending it twice funds every gift twice.",
            "Nothing is saved. If this tab closes or reloads, every gift you fund is lost for good.",
            "This card holds the gift itself. A saved picture sits in the phone's photo library and its backups; whoever can see the picture can take the gift.",
            "This card holds the gift itself. A saved picture sits in the phone's photo library and its backups; whoever can see the picture can take the gift."
        ],
        "asked": [
            "paperbag@500000"
        ],
        "after": [
            "The payment for the wrapper is not seen: these gifts will open in the plain wrapper."
        ],
        "later": []
    },
    "links paid dev": {
        "fund": [
            "https://cashtab.com/#/send?bip21=ecash:qqyn5v0ktaf8u5jvna0v3h33nvwqx64vnc72edpuqt?amount=20.00&op_return_raw=0445474946020011056d6563686114093a31f65f527e524c9f5ec8de319b1c036aac9e1485fbb8892d58d780704391c74b2f4eff5afd217714f9609e6ab9c1ae8f38093de302ace79a0e1c7738&addr=ecash:qzzlhwyf94vd0qrsgwguwje0fml44lfpwuxa5pvapa&amount=21.00&addr=ecash:qrukp8n2h8q6arecpy77xq4vu7dqu8rh8q9kcg6t52&amount=22.00&addr=ecash:qzxkp3k3tzp5f6jxa7anuq7a39rhqx5uyc4zpyzdkx&amount=700.00"
        ],
        "lines": [
            "63 XEC of gifts and 700 XEC for the wrapper, paid once.",
            "",
            "Too long for a QR code: open your wallet with a button above.",
            "One file opens any gift from its link without this site. It is for later; you do not need it now. Keep it where you keep the link.",
            "One kind of token for each payment. An NFT is one of a kind: it cannot be sent to several gifts.",
            "With a token the network fee for taking it home rises to about 4.28 XEC, so the recipient gets less XEC than worked out above.",
            "Package qqyn…puqt⧉",
            "Package qzzl…vapa⧉",
            "Package qruk…6t52⧉",
            "",
            "3 links are 3 gifts: whoever has a link can take that gift. The file has no password: whoever opens it can take every gift in it.",
            "Keep this tab open until it says “Funded”. After a reload the funding buttons here are gone; from then on you can only open the gift link to look.",
            "Your wallet was already opened with this payment. Sending it twice funds every gift twice.",
            "Nothing is saved. If this tab closes or reloads, every gift you fund is lost for good.",
            "This card holds the gift itself. A saved picture sits in the phone's photo library and its backups; whoever can see the picture can take the gift.",
            "This card holds the gift itself. A saved picture sits in the phone's photo library and its backups; whoever can see the picture can take the gift.",
            "This card holds the gift itself. A saved picture sits in the phone's photo library and its backups; whoever can see the picture can take the gift."
        ],
        "asked": [
            "mecha@70000"
        ],
        "after": [
            "The payment for the wrapper is not seen: these gifts will open in the plain wrapper."
        ],
        "later": []
    },
    "links licensed": {
        "fund": [
            "https://cashtab.com/#/send?bip21=ecash:qqyn5v0ktaf8u5jvna0v3h33nvwqx64vnc72edpuqt?amount=20.00&op_return_raw=0445474946020011056d6563686114093a31f65f527e524c9f5ec8de319b1c036aac9e1485fbb8892d58d780704391c74b2f4eff5afd2177&addr=ecash:qzzlhwyf94vd0qrsgwguwje0fml44lfpwuxa5pvapa&amount=21.00&addr=ecash:qzxkp3k3tzp5f6jxa7anuq7a39rhqx5uyc4zpyzdkx&amount=900.00"
        ],
        "lines": [
            "41 XEC of gifts and 900 XEC for the wrapper, paid once.",
            "",
            "One file opens any gift from its link without this site. It is for later; you do not need it now. Keep it where you keep the link.",
            "One kind of token for each payment. An NFT is one of a kind: it cannot be sent to several gifts.",
            "With a token the network fee for taking it home rises to about 4.28 XEC, so the recipient gets less XEC than worked out above.",
            "Package qqyn…puqt⧉",
            "Package qzzl…vapa⧉",
            "",
            "2 links are 2 gifts: whoever has a link can take that gift. The file has no password: whoever opens it can take every gift in it.",
            "Keep this tab open until it says “Funded”. After a reload the funding buttons here are gone; from then on you can only open the gift link to look.",
            "Your wallet was already opened with this payment. Sending it twice funds every gift twice.",
            "Nothing is saved. If this tab closes or reloads, every gift you fund is lost for good.",
            "This card holds the gift itself. A saved picture sits in the phone's photo library and its backups; whoever can see the picture can take the gift.",
            "This card holds the gift itself. A saved picture sits in the phone's photo library and its backups; whoever can see the picture can take the gift."
        ],
        "asked": [
            "mecha@90000"
        ],
        "after": [
            "The payment for the wrapper is not seen: these gifts will open in the plain wrapper."
        ],
        "later": []
    },
    "links unknown": {
        "fund": [
            "https://cashtab.com/#/send?bip21=ecash:qqyn5v0ktaf8u5jvna0v3h33nvwqx64vnc72edpuqt?amount=20.00&addr=ecash:qzzlhwyf94vd0qrsgwguwje0fml44lfpwuxa5pvapa&amount=21.00"
        ],
        "lines": [
            "",
            "One file opens any gift from its link without this site. It is for later; you do not need it now. Keep it where you keep the link.",
            "One kind of token for each payment. An NFT is one of a kind: it cannot be sent to several gifts.",
            "With a token the network fee for taking it home rises to about 4.28 XEC, so the recipient gets less XEC than worked out above.",
            "Package qqyn…puqt⧉",
            "Package qzzl…vapa⧉",
            "",
            "2 links are 2 gifts: whoever has a link can take that gift. The file has no password: whoever opens it can take every gift in it.",
            "Keep this tab open until it says “Funded”. After a reload the funding buttons here are gone; from then on you can only open the gift link to look.",
            "Your wallet was already opened with this payment. Sending it twice funds every gift twice.",
            "Nothing is saved. If this tab closes or reloads, every gift you fund is lost for good.",
            "This card holds the gift itself. A saved picture sits in the phone's photo library and its backups; whoever can see the picture can take the gift.",
            "This card holds the gift itself. A saved picture sits in the phone's photo library and its backups; whoever can see the picture can take the gift."
        ],
        "asked": [],
        "after": [
            ""
        ],
        "later": []
    },
    "open paid table": {
        "fund": [
            "https://cashtab.com/#/send?bip21=ecash:qpt9nq8caqla4dsy6gzvgzfx04euar7aqvldjxw4zg?amount=20.00&op_return_raw=044547494602001108706170657262616714565980f8e83fdab604d204c409267d73ce8fdd03149f50b93621c265edfc9862aa82dd4f038542e1b814944f36b035271b38d5d17d3b9cf411bd6b3805781485320aeef2116644d5a486551bd0ca2b8f1a0d4e&addr=ecash:qz04pwfky8pxtm0unp324qkafupc2shphq5rkjf3lz&amount=21.00&addr=ecash:qz2y7d4sx5n3kwx4697nh885zx7kkwq90q0nym2k9q&amount=22.00&addr=ecash:qzznyzhw7ggkv3x45jr92x7seg4c7xsdfcm4gumhra&amount=23.00&addr=ecash:qr38yephwnwfv5pp0r6w7hxcp25607keg5uratxner&amount=5000.00"
        ],
        "lines": [
            "86 XEC of gifts and 5,000 XEC for the wrapper, paid once.",
            "",
            "Too long for a QR code: open your wallet with a button above.",
            "One file opens any gift from its link without this site. It is for later; you do not need it now. Keep it where you keep the link.",
            "One kind of token for each payment. An NFT is one of a kind: it cannot be sent to several gifts.",
            "With a token the network fee for taking it home rises to about 4.28 XEC, so the recipient gets less XEC than worked out above.",
            "Opened through the one link above: each opening takes the next gift in this list.",
            "Package qpt9…w4zg⧉",
            "Opened through the one link above: each opening takes the next gift in this list.",
            "Package qz04…f3lz⧉",
            "Opened through the one link above: each opening takes the next gift in this list.",
            "Package qz2y…2k9q⧉",
            "Opened through the one link above: each opening takes the next gift in this list.",
            "Package qzzn…mhra⧉",
            "",
            "This card holds the gift itself. A saved picture sits in the phone's photo library and its backups; whoever can see the picture can take the gift.",
            "Whoever has this link can open it again and take another part. Send it only to people you trust.",
            "Keep this tab open until it says “Funded”. After a reload the funding buttons here are gone; from then on you can only open the gift link to look.",
            "Your wallet was already opened with this payment. Sending it twice funds every gift twice.",
            "Nothing is saved. If this tab closes or reloads, every gift you fund is lost for good."
        ],
        "asked": [
            "paperbag@500000"
        ],
        "after": [
            "The payment for the wrapper is not seen: these gifts will open in the plain wrapper."
        ],
        "later": []
    },
    "open paid split": {
        "fund": [
            "https://cashtab.com/#/send?bip21=ecash:qpt9nq8caqla4dsy6gzvgzfx04euar7aqvldjxw4zg?amount=20.00&op_return_raw=044547494602001108706170657262616714565980f8e83fdab604d204c409267d73ce8fdd03149f50b93621c265edfc9862aa82dd4f038542e1b814944f36b035271b38d5d17d3b9cf411bd6b3805781485320aeef2116644d5a486551bd0ca2b8f1a0d4e1414efe8a582887c9d28521f75352093ae50181b1214002c7206962d732d8db0f61fa155a181b6a265cc&addr=ecash:qz04pwfky8pxtm0unp324qkafupc2shphq5rkjf3lz&amount=21.00&addr=ecash:qz2y7d4sx5n3kwx4697nh885zx7kkwq90q0nym2k9q&amount=22.00&addr=ecash:qzznyzhw7ggkv3x45jr92x7seg4c7xsdfcm4gumhra&amount=23.00&addr=ecash:qq2wl699s2y8e8fg2g0h2dfqjwh9qxqmzg57r6l5yj&amount=24.00&addr=ecash:qqqzcusxjckhxtvdkrmplg245xqmdgn9es8m5gtlhz&amount=25.00&addr=ecash:qr38yephwnwfv5pp0r6w7hxcp25607keg5uratxner&amount=5000.00",
            "https://cashtab.com/#/send?bip21=ecash:qryjkarrkj4c3cuuz5wtvy5654jaetqayqpq2xsk63?amount=26.00&op_return_raw=044547494602001108706170657262616714c92b7463b4ab88e39c151cb6129aa565dcac1d2014ab03ab6ea8d6feaf627129d3ba5dae2ef705286b145a74f1af9e7221c0a630692ec6145b947d903d3014bfdaae32ced6a855519504866ea2ed7a8a1f6320141a6a807ecc5604f188d48428068643f39fb9deb714ff51c6c3f745f2c57260473a8801fe31f228d633&addr=ecash:qz4s82mw4rt0atmzwy5a8wja4ch0wpfgdvh0cz50rt&amount=27.00&addr=ecash:qpd8fud0neezrs9xxp5ja3s5tw28mypaxq99zavdhq&amount=28.00&addr=ecash:qzla4t3jemt2s423j5zgvm4za4ag58mryqhcj8gnru&amount=29.00&addr=ecash:qqdx4qr7e3tqfuvg6jzzsp5xg0eelww7kuph65kafk&amount=30.00&addr=ecash:qrl4r3kr7azl93tjvprn4zqplccly2xkxvtjgvswhl&amount=31.00&addr=ecash:qr38yephwnwfv5pp0r6w7hxcp25607keg5uratxner&amount=5000.00"
        ],
        "lines": [
            "306 XEC of gifts, and 5,000 XEC for the wrapper in each of the 2 payments: 10,000 XEC for the wrapper.",
            "",
            "",
            "One file opens any gift from its link without this site. It is for later; you do not need it now. Keep it where you keep the link.",
            "One kind of token for each payment. An NFT is one of a kind: it cannot be sent to several gifts.",
            "With a token the network fee for taking it home rises to about 4.28 XEC, so the recipient gets less XEC than worked out above.",
            "",
            "This card holds the gift itself. A saved picture sits in the phone's photo library and its backups; whoever can see the picture can take the gift.",
            "Whoever has this link can open it again and take another part. Send it only to people you trust.",
            "Keep this tab open until it says “Funded”. After a reload the funding buttons here are gone; from then on you can only open the gift link to look.",
            "Send each payment once, with its own buttons. A payment sent twice funds its gifts twice.",
            "Keep this tab open until every payment is sent: a payment not sent before the tab closes or reloads cannot be sent from here later. Gifts already funded stay in the links you saved.",
            "Your wallet was already opened with this payment. Sending it twice funds every gift twice.",
            "Your wallet was already opened with this payment. Sending it twice funds every gift twice."
        ],
        "asked": [
            "paperbag@500000",
            "paperbag@500000"
        ],
        "after": [
            "The payment for the wrapper is not seen: these gifts will open in the plain wrapper.",
            "The payment for the wrapper is not seen: these gifts will open in the plain wrapper."
        ],
        "later": []
    },
    "open free split": {
        "fund": [
            "https://cashtab.com/#/send?bip21=ecash:qpt9nq8caqla4dsy6gzvgzfx04euar7aqvldjxw4zg?amount=20.00&addr=ecash:qz04pwfky8pxtm0unp324qkafupc2shphq5rkjf3lz&amount=21.00&addr=ecash:qz2y7d4sx5n3kwx4697nh885zx7kkwq90q0nym2k9q&amount=22.00&addr=ecash:qzznyzhw7ggkv3x45jr92x7seg4c7xsdfcm4gumhra&amount=23.00&addr=ecash:qq2wl699s2y8e8fg2g0h2dfqjwh9qxqmzg57r6l5yj&amount=24.00&addr=ecash:qqqzcusxjckhxtvdkrmplg245xqmdgn9es8m5gtlhz&amount=25.00",
            "https://cashtab.com/#/send?bip21=ecash:qryjkarrkj4c3cuuz5wtvy5654jaetqayqpq2xsk63?amount=26.00&addr=ecash:qz4s82mw4rt0atmzwy5a8wja4ch0wpfgdvh0cz50rt&amount=27.00&addr=ecash:qpd8fud0neezrs9xxp5ja3s5tw28mypaxq99zavdhq&amount=28.00&addr=ecash:qzla4t3jemt2s423j5zgvm4za4ag58mryqhcj8gnru&amount=29.00&addr=ecash:qqdx4qr7e3tqfuvg6jzzsp5xg0eelww7kuph65kafk&amount=30.00&addr=ecash:qrl4r3kr7azl93tjvprn4zqplccly2xkxvtjgvswhl&amount=31.00"
        ],
        "lines": [
            "",
            "",
            "One file opens any gift from its link without this site. It is for later; you do not need it now. Keep it where you keep the link.",
            "One kind of token for each payment. An NFT is one of a kind: it cannot be sent to several gifts.",
            "With a token the network fee for taking it home rises to about 4.28 XEC, so the recipient gets less XEC than worked out above.",
            "",
            "This card holds the gift itself. A saved picture sits in the phone's photo library and its backups; whoever can see the picture can take the gift.",
            "Whoever has this link can open it again and take another part. Send it only to people you trust.",
            "Keep this tab open until it says “Funded”. After a reload the funding buttons here are gone; from then on you can only open the gift link to look.",
            "Send each payment once, with its own buttons. A payment sent twice funds its gifts twice.",
            "Keep this tab open until every payment is sent: a payment not sent before the tab closes or reloads cannot be sent from here later. Gifts already funded stay in the links you saved.",
            "Your wallet was already opened with this payment. Sending it twice funds every gift twice.",
            "Your wallet was already opened with this payment. Sending it twice funds every gift twice."
        ],
        "asked": [],
        "after": [
            "",
            ""
        ],
        "later": []
    },
    "open unknown": {
        "fund": [
            "https://cashtab.com/#/send?bip21=ecash:qpt9nq8caqla4dsy6gzvgzfx04euar7aqvldjxw4zg?amount=20.00&addr=ecash:qz04pwfky8pxtm0unp324qkafupc2shphq5rkjf3lz&amount=21.00&addr=ecash:qz2y7d4sx5n3kwx4697nh885zx7kkwq90q0nym2k9q&amount=22.00&addr=ecash:qzznyzhw7ggkv3x45jr92x7seg4c7xsdfcm4gumhra&amount=23.00"
        ],
        "lines": [
            "",
            "One file opens any gift from its link without this site. It is for later; you do not need it now. Keep it where you keep the link.",
            "One kind of token for each payment. An NFT is one of a kind: it cannot be sent to several gifts.",
            "With a token the network fee for taking it home rises to about 4.28 XEC, so the recipient gets less XEC than worked out above.",
            "Opened through the one link above: each opening takes the next gift in this list.",
            "Package qpt9…w4zg⧉",
            "Opened through the one link above: each opening takes the next gift in this list.",
            "Package qz04…f3lz⧉",
            "Opened through the one link above: each opening takes the next gift in this list.",
            "Package qz2y…2k9q⧉",
            "Opened through the one link above: each opening takes the next gift in this list.",
            "Package qzzn…mhra⧉",
            "",
            "This card holds the gift itself. A saved picture sits in the phone's photo library and its backups; whoever can see the picture can take the gift.",
            "Whoever has this link can open it again and take another part. Send it only to people you trust.",
            "Keep this tab open until it says “Funded”. After a reload the funding buttons here are gone; from then on you can only open the gift link to look.",
            "Your wallet was already opened with this payment. Sending it twice funds every gift twice.",
            "Nothing is saved. If this tab closes or reloads, every gift you fund is lost for good."
        ],
        "asked": [],
        "after": [
            ""
        ],
        "later": []
    }
};
