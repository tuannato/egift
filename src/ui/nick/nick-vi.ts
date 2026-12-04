import type { NickWords } from './words';

/** Biệt danh tiếng Việt, con vật đứng trước: "Cáo Lười". */
export const words: NickWords = {
    animals: 'Cáo,Cú,Cánh Cụt,Gấu Trúc,Koala,Rùa,Nhím,Cá Voi,Thỏ,Rái Cá,Mèo,Rồng,Gấu,Sư Tử,Hổ,Voi,Hươu Cao Cổ,Ngựa Vằn,Cá Heo,Sâu Bướm,Bạch Tuộc,Cua,Ong,Bướm,Mực,Ốc Sên,Vịt,Thiên Nga,Hồng Hạc,Vẹt,Sóc,Gấu Mèo,Lạc Đà Lama,Chim Sẻ,Kỳ Lân,Bò Rừng,Hamster,Chuột,Gấu Lười,Chuột Túi,Nai,Sói,Cá,Cá Sấu,Công,Tắc Kè,Báo,Đại Bàng,Lửng,Khủng Long'.split(','),
    adjectives: 'Lười,Dễ Thương,Rạng Rỡ,Dũng Cảm,Thông Thái,Hiền,Ngái Ngủ,Vui Vẻ,Khiêm Tốn,Tươi Cười,Ấm Áp,Điềm Tĩnh,Lanh Lợi,Tò Mò,May Mắn,Mơ Mộng,Bông Xù,Thân Thiện,Hài Hước,Tốt Bụng,Mạnh Mẽ,Cao Quý,Kiên Nhẫn,Tinh Nghịch,Lễ Phép,Nhanh Nhẹn,Trầm Lặng,Nhút Nhát,Ngọt Ngào,Tí Hon,Ngầu,Duyên Dáng,Trung Thành,Đói Bụng,Kiêu Hãnh,Nhảy Nhót,Thanh Lịch,Thật Thà,Bận Rộn,Líu Lo'.split(','),
    order: 'na',
    join: ' ',
    ui: {
        taken: 'Đã nhận {k}/{n}',
        many: '{n} người nhận',
        one: '1 người nhận',
        least: 'ít nhất {n} người nhận',
        big: 'nhiều nhất trước',
        order: 'theo thứ tự nhận',
        col: 'Người nhận',
        you: 'Bạn',
        reading: 'Đang đọc một vài món quà đã đi đâu…',
        riddle: 'Chỉ hiện các món quà sau câu trả lời của bạn.',
    },
};
