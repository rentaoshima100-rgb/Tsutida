/* eslint-disable */
type Memo = { id: string; plain: boolean; ctx: "A" | "B" | "C"; text: string; t: Record<string, any>; alt?: Record<string, any[]>; ask?: string[]; note?: string; mismatch?: string | string[]; per?: boolean; [k: string]: unknown };
// yomi5 電話メモ 50件。ctx = どの行事の画面で貼ったか。
// kids: お子さま1人ずつ {name, klass, dvd, bd}。per:false は「1人ずつの枚数は書いていない」。
// dvd/bd = 合計枚数。pay: bank/cash/card/conbini/cod。receive: school/mail。mismatch: 画面の行事と合わない理由
export const CTX: Record<"A" | "B" | "C", { school: string; event: string; bd: boolean; classes: { grade: string; name: string }[]; [k: string]: unknown }> = {
 A:{school:'桜台小学校',event:'学習発表会',date:'2026-11-21',dvd:true,bd:true,price:2500,bdPrice:3000,second:1500,
    classes:[1,2,3,4,5,6].flatMap(g=>[1,2,3].map(c=>({grade:`${g}年`,name:`${c}組`})))},
 B:{school:'若草幼稚園',event:'生活発表会',date:'2026-12-05',dvd:true,bd:false,price:3000,bdPrice:null,second:null,
    classes:[{grade:'年少',name:'もも組'},{grade:'年中',name:'ちゅうりっぷ組'},{grade:'年長',name:'ひまわり組'}]},
 C:{school:'西山中学校',event:'合唱コンクール',date:'2026-10-30',dvd:true,bd:true,price:2800,bdPrice:3500,second:null,
    classes:[1,2,3].flatMap(g=>[1,2,3,4].map(c=>({grade:`${g}年`,name:`${c}組`})))},
};
export const schools = ['桜台小学校','若草幼稚園','西山中学校','北丘小学校','ひかり保育園','東光保育園','城北第二小学校'];
const k=(name: string | null,klass: string | null,dvd: number | null=0,bd: number | null=0)=>({name,klass,dvd,bd});
export const MEMOS: Memo[] = [
{ id:'O01', plain:true, ctx:'A', text:`桜台小 学習発表会
3年2組 田中 美咲ちゃん
DVD 1枚
お母さん 田中 裕子さん
TEL 090-1234-5601
〒910-0023 福井市順化1-2-3
銀行振込
学校で受け取り`,
 t:{kids:[k('田中美咲','3年2組',1)],dvd:1,bd:0,customer:'田中裕子',phone:'09012345601',zip:'9100023',address:'福井市順化1-2-3',pay:'bank',receive:'school'} },
{ id:'O02', plain:true, ctx:'A', text:`10:20 電話
山田太郎くん（1年1組）のお母さん、山田恵子さんから。
DVD2枚注文。電話080-2345-6702。
受け取りは学校、支払いは振込で。`,
 t:{kids:[k('山田太郎','1年1組',2)],dvd:2,bd:0,customer:'山田恵子',phone:'08023456702',zip:null,address:null,pay:'bank',receive:'school'} },
{ id:'O03', plain:true, ctx:'B', text:`若草幼稚園　ひまわり組　佐藤はるとくん
DVD１枚
注文者　佐藤なおみ様
電話　0776-12-3403
住所　〒918-8015 福井市花堂南2-4-6
郵送希望
お支払いは振込`,
 t:{kids:[k('佐藤はると','ひまわり組',1)],dvd:1,bd:0,customer:'佐藤なおみ',phone:'0776123403',zip:'9188015',address:'福井市花堂南2-4-6',pay:'bank',receive:'mail'} },
{ id:'O04', plain:true, ctx:'C', text:`西山中 合唱コンクール
2年3組 木村 陸
ブルーレイ1枚
木村 真由美
090-3456-7804
学校受け取り　現金`,
 t:{kids:[k('木村陸','2年3組',0,1)],dvd:0,bd:1,customer:'木村真由美',phone:'09034567804',zip:null,address:null,pay:'cash',receive:'school'} },
{ id:'O05', plain:true, ctx:'A', text:`きょうだい2人分の注文
①4年1組 鈴木 蓮
②1年3組 鈴木 葵
DVDを1枚ずつ
注文者は父の鈴木 健一さん
電話 090-4567-8905
〒910-0854 福井市御幸3-1-10
郵送、振込`,
 t:{kids:[k('鈴木蓮','4年1組',1),k('鈴木葵','1年3組',1)],dvd:2,bd:0,customer:'鈴木健一',phone:'09045678905',zip:'9100854',address:'福井市御幸3-1-10',pay:'bank',receive:'mail'} },
{ id:'O06', plain:true, ctx:'B', text:`年中 ちゅうりっぷ組
伊藤 さくら
DVD 2枚（おばあちゃんの分も）
母 伊藤 香織
080-5678-9006
園で受け取ります
コンビニ払い希望`,
 t:{kids:[k('伊藤さくら','ちゅうりっぷ組',2)],dvd:2,bd:0,customer:'伊藤香織',phone:'08056789006',zip:null,address:null,pay:'conbini',receive:'school'} },
{ id:'O07', plain:true, ctx:'A', text:`5年3組の渡辺大輝さんのお母様（渡辺智子様）よりお電話。DVD1枚とブルーレイ1枚。郵便番号910-0017、福井市文京5-8-2 コーポ文京203号室。携帯090-6789-0107。郵送希望、支払いは銀行振込。`,
 t:{kids:[k('渡辺大輝','5年3組',1,1)],dvd:1,bd:1,customer:'渡辺智子',phone:'09067890107',zip:'9100017',address:'福井市文京5-8-2 コーポ文京203号室',pay:'bank',receive:'mail'} },
{ id:'O08', plain:true, ctx:'C', text:`1-4 中村 優斗  DVD×1
保護者：中村 由美子
tel: 090 7890 1208
受取：学校
支払：振込`,
 t:{kids:[k('中村優斗','1年4組',1)],dvd:1,bd:0,customer:'中村由美子',phone:'09078901208',zip:null,address:null,pay:'bank',receive:'school'} },
{ id:'O09', plain:true, ctx:'A', text:`お名前：小林 芽衣（こばやし めい）
クラス：6年1組
枚数：DVD 3枚
ご注文者：小林 正樹
お電話：070-1122-3309
ご住所：〒919-0321 福井市下河北町12-5
お支払い：銀行振込
お受け取り：郵送`,
 t:{kids:[k('小林芽衣','6年1組',3)],dvd:3,bd:0,customer:'小林正樹',phone:'07011223309',zip:'9190321',address:'福井市下河北町12-5',pay:'bank',receive:'mail'} },
{ id:'O10', plain:true, ctx:'B', text:`もも組の加藤りんちゃんママ、加藤あゆみさん。DVD1枚、園受け取り。電話は090-2233-4410。支払い方法は振り込み。`,
 t:{kids:[k('加藤りん','もも組',1)],dvd:1,bd:0,customer:'加藤あゆみ',phone:'09022334410',zip:null,address:null,pay:'bank',receive:'school'} },
{ id:'O11', plain:true, ctx:'A', text:`2年1組　吉田 結衣　DVD1
吉田 美香　0776-55-6611
福井市二の宮4-12-8　〒910-0015
学校で受け取り／現金でお支払い`,
 t:{kids:[k('吉田結衣','2年1組',1)],dvd:1,bd:0,customer:'吉田美香',phone:'0776556611',zip:'9100015',address:'福井市二の宮4-12-8',pay:'cash',receive:'school'} },
{ id:'O12', plain:true, ctx:'C', text:`3年1組 山本 海斗
BD 2枚
山本 さゆり
090-3344-5512
〒910-0005 福井県福井市大手2-9-1 大手マンション1002
配送 振込`,
 t:{kids:[k('山本海斗','3年1組',0,2)],dvd:0,bd:2,customer:'山本さゆり',phone:'09033445512',zip:'9100005',address:'福井県福井市大手2-9-1 大手マンション1002',pay:'bank',receive:'mail'} },
{ id:'O13', plain:true, ctx:'A', text:`電話メモ 12/26 15:40 / 4年2組 松本 莉子 / DVD 1枚 / 母・松本 直子 / 080-4455-6613 / 受取 学校 / 振込`,
 t:{kids:[k('松本莉子','4年2組',1)],dvd:1,bd:0,customer:'松本直子',phone:'08044556613',zip:null,address:null,pay:'bank',receive:'school'} },
{ id:'O14', plain:true, ctx:'A', text:`井上 颯太くん 2年3組
DVDとブルーレイ 1枚ずつ
井上 浩二（父）
携帯 090-5566-7714
〒918-8104 福井市板垣4丁目10番5号
郵送でお願いします
支払 振込`,
 t:{kids:[k('井上颯太','2年3組',1,1)],dvd:1,bd:1,customer:'井上浩二',phone:'09055667714',zip:'9188104',address:'福井市板垣4丁目10番5号',pay:'bank',receive:'mail'} },
{ id:'O15', plain:true, ctx:'B', text:`双子さん
ひまわり組 清水 ゆい、清水 まい
DVDは2枚
清水 千夏様 080-6677-8815
園渡し・振込`,
 per:false,
 t:{kids:[k('清水ゆい','ひまわり組',1),k('清水まい','ひまわり組',1)],dvd:2,bd:0,customer:'清水千夏',phone:'08066778815',zip:null,address:null,pay:'bank',receive:'school'} },
{ id:'O16', plain:true, ctx:'A', text:`6年2組 斉藤 拓海くん。DVD1枚お願いしますとのこと。おばあさまからのお電話で、斉藤 ヨシ子さん。自宅 0776-66-7716。学校受け取り。代金は学校へ持参。`,
 t:{kids:[k('斉藤拓海','6年2組',1)],dvd:1,bd:0,customer:'斉藤ヨシ子',phone:'0776667716',zip:null,address:null,pay:'cash',receive:'school'} },
{ id:'O17', plain:true, ctx:'C', text:`西山中学校2年1組
森 彩花
DVD 1
ブルーレイ 1
注文者 森 雅之
電話番号 090-7788-9917
郵便番号 9188231
住所 福井市問屋町3丁目201
クレジットカード払い
自宅へ発送`,
 t:{kids:[k('森彩花','2年1組',1,1)],dvd:1,bd:1,customer:'森雅之',phone:'09077889917',zip:'9188231',address:'福井市問屋町3丁目201',pay:'card',receive:'mail'} },
{ id:'O18', plain:true, ctx:'A', text:`3年1組 池田 悠真、DVD2枚。池田 沙織さん 070-8899-0018。学校受取。銀行振込。領収書ほしいとのこと。`,
 t:{kids:[k('池田悠真','3年1組',2)],dvd:2,bd:0,customer:'池田沙織',phone:'07088990018',zip:null,address:null,pay:'bank',receive:'school'} },
{ id:'O19', plain:true, ctx:'A', text:`橋本 心春 ５年１組
ＤＶＤ　１枚
ＴＥＬ　０９０－９９００－１１１９
注文者　橋本 和也
受け取り　学校
支払い　振込み`,
 t:{kids:[k('橋本心春','5年1組',1)],dvd:1,bd:0,customer:'橋本和也',phone:'09099001119',zip:null,address:null,pay:'bank',receive:'school'} },
{ id:'O20', plain:true, ctx:'B', text:`[12/25 11:05] 若草幼稚園 生活発表会
阿部 そうた（年長 ひまわり組）DVD 1枚
阿部 美穂さん 090-1011-1220
〒910-0804 福井市高木中央2-701
郵送 / 振込`,
 t:{kids:[k('阿部そうた','ひまわり組',1)],dvd:1,bd:0,customer:'阿部美穂',phone:'09010111220',zip:'9100804',address:'福井市高木中央2-701',pay:'bank',receive:'mail'} },
{ id:'O21', plain:true, ctx:'A', text:`石川家
・1年2組 石川 杏　DVD1枚
・3年3組 石川 樹　DVD1枚、ブルーレイ1枚
・5年2組 石川 楓　DVD1枚
石川 麻衣さん 080-1213-1421
〒910-0067 福井市新田塚2-20-7
郵送 振込`,
 t:{kids:[k('石川杏','1年2組',1),k('石川樹','3年3組',1,1),k('石川楓','5年2組',1)],dvd:3,bd:1,customer:'石川麻衣',phone:'08012131421',zip:'9100067',address:'福井市新田塚2-20-7',pay:'bank',receive:'mail'} },
{ id:'O22', plain:true, ctx:'C', text:`3年2組の前田翔くん、DVD1枚。お母さんの前田久美さん。連絡先は090-1415-1622。学校で受け取って、支払いは現金。`,
 t:{kids:[k('前田翔','3年2組',1)],dvd:1,bd:0,customer:'前田久美',phone:'09014151622',zip:null,address:null,pay:'cash',receive:'school'} },
{ id:'O23', plain:true, ctx:'A', text:`藤田 陽菜 / 1年1組 / DVD / 1枚
藤田 理恵 / 090-1617-1823
910-0842 福井市開発5-1-14
郵送・銀行振込`,
 t:{kids:[k('藤田陽菜','1年1組',1)],dvd:1,bd:0,customer:'藤田理恵',phone:'09016171823',zip:'9100842',address:'福井市開発5-1-14',pay:'bank',receive:'mail'} },
{ id:'O24', plain:true, ctx:'A', text:`岡田 蒼くん（4年3組）DVD1枚　電話080-1819-2024　お父さん　岡田 誠さん　お支払いは代引き、郵送　〒918-8205 福井市北四ツ居2-3-9`,
 t:{kids:[k('岡田蒼','4年3組',1)],dvd:1,bd:0,customer:'岡田誠',phone:'08018192024',zip:'9188205',address:'福井市北四ツ居2-3-9',pay:'cod',receive:'mail'} },
{ id:'O25', plain:true, ctx:'B', text:`後藤 ひなたちゃん　ちゅうりっぷ組
後藤 明美さん　090-2021-2225
DVD 1枚　園で受取　振込`,
 t:{kids:[k('後藤ひなた','ちゅうりっぷ組',1)],dvd:1,bd:0,customer:'後藤明美',phone:'09020212225',zip:null,address:null,pay:'bank',receive:'school'} },
{ id:'O26', plain:true, ctx:'A', text:`村上 湊 2年2組、DVD4枚。（両家の祖父母の分）村上 梨花さん 090-2223-2426 学校 振込`,
 t:{kids:[k('村上湊','2年2組',4)],dvd:4,bd:0,customer:'村上梨花',phone:'09022232426',zip:null,address:null,pay:'bank',receive:'school'} },
{ id:'O27', plain:true, ctx:'C', text:`1年2組 近藤 凜
DVD1枚
近藤 隆 080-2425-2627
〒910-0859 福井市日之出1-15-3-405
郵送、コンビニ払い`,
 t:{kids:[k('近藤凜','1年2組',1)],dvd:1,bd:0,customer:'近藤隆',phone:'08024252627',zip:'9100859',address:'福井市日之出1-15-3-405',pay:'conbini',receive:'mail'} },
{ id:'O28', plain:false, note:'枚数の言い直し', ctx:'A', text:`3年2組 長谷川 奏太 DVD2枚→やっぱり1枚でよいとのこと。長谷川 絵美さん 090-2627-2828 学校受取 振込`,
 t:{kids:[k('長谷川奏太','3年2組',1)],dvd:1,bd:0,customer:'長谷川絵美',phone:'09026272828',zip:null,address:null,pay:'bank',receive:'school'} },
{ id:'O29', plain:false, note:'漢字の説明', ctx:'A', text:`4年1組 わたなべさくらちゃん。渡るに辺の渡辺、桜は木へんの桜。DVD1枚。お母さん渡辺 久美子さん 電話0776-28-2929 学校渡し 振込`,
 t:{kids:[k('渡辺桜','4年1組',1)],dvd:1,bd:0,customer:'渡辺久美子',phone:'0776282929',zip:null,address:null,pay:'bank',receive:'school'}, alt:{names:['わたなべさくら']} },
{ id:'O30', plain:false, note:'話しことば・漢数字', ctx:'A', text:`遠藤さんちの結菜ちゃん（6の1）、円盤はDVDで二枚くださいって。お母さん遠藤 千尋さん 080-3031-3230 学校でもらう。お金は振り込む。`,
 t:{kids:[k('遠藤結菜','6年1組',2)],dvd:2,bd:0,customer:'遠藤千尋',phone:'08030313230',zip:null,address:null,pay:'bank',receive:'school'}, alt:{names:['結菜']} },
{ id:'O31', plain:false, note:'電話の書き直し', ctx:'C', text:`2年4組 青木 駿 DVD1枚 青木 美紀さん 090-3233-3431 ←ちがう、090-3233-3413 が正しい 学校受取 現金`,
 t:{kids:[k('青木駿','2年4組',1)],dvd:1,bd:0,customer:'青木美紀',phone:'09032333413',zip:null,address:null,pay:'cash',receive:'school'} },
{ id:'O32', plain:false, note:'福井弁', ctx:'B', text:`ひまわり組の坂本こはるちゃんのばあちゃんから電話やって。DVD1枚ほしいんやと。坂本 トミ子さん、0776-34-3532。園で受け取るって。お金は振込にするんやって。`,
 t:{kids:[k('坂本こはる','ひまわり組',1)],dvd:1,bd:0,customer:'坂本トミ子',phone:'0776343532',zip:null,address:null,pay:'bank',receive:'school'} },
{ id:'O33', plain:true, ctx:'A', text:`はじめまして。桜台小学校5年2組の福田凌の母です。
学習発表会のDVDを1枚注文したいのですが、サイトがうまく開けませんでした。
こちらで注文できますでしょうか。
住所は〒910-0033 福井市三ツ屋町8-14です。できれば郵送で、支払いは銀行振込を希望します。
電話は090-3637-3833です。
福田 陽子`,
 t:{kids:[k('福田凌','5年2組',1)],dvd:1,bd:0,customer:'福田陽子',phone:'09036373833',zip:'9100033',address:'福井市三ツ屋町8-14',pay:'bank',receive:'mail'} },
{ id:'O34', plain:true, ctx:'A', text:`上の子 6年3組 三浦 大和 DVD1、下の子 2年1組 三浦 花 ブルーレイ1。三浦 早苗さん。080-3839-4034。郵送〒910-0147 福井市下荒井町20-6。振込。`,
 t:{kids:[k('三浦大和','6年3組',1,0),k('三浦花','2年1組',0,1)],dvd:1,bd:1,customer:'三浦早苗',phone:'08038394034',zip:'9100147',address:'福井市下荒井町20-6',pay:'bank',receive:'mail'} },
{ id:'O35', plain:false, note:'枚数を聞き忘れ', ctx:'A', ask:['dvd'], text:`1年3組 西田 蓮太郎 DVDほしい。枚数は聞き忘れ。西田 あかねさん 090-4041-4235 折り返し要。`,
 t:{kids:[k('西田蓮太郎','1年3組',null)],dvd:null,bd:0,customer:'西田あかね',phone:'09040414235',zip:null,address:null,pay:null,receive:null} },
{ id:'O36', plain:false, note:'電話が2つ', ctx:'C', text:`3年4組 原田 美桜 DVD1枚 原田 剛さん 自宅0776-42-4336 携帯090-4243-4436（日中は携帯へ） 学校 振込`,
 t:{kids:[k('原田美桜','3年4組',1)],dvd:1,bd:0,customer:'原田剛',phone:'09042434436',zip:null,address:null,pay:'bank',receive:'school'} },
{ id:'O37', plain:false, note:'受け取りを迷っている', ctx:'A', ask:['receive'], text:`5年1組 小川 新 DVD1 小川 典子さん 080-4445-4637 福井市足羽1-6-22 受け取りは郵送か学校か迷っている、また電話する 振込`,
 t:{kids:[k('小川新','5年1組',1)],dvd:1,bd:0,customer:'小川典子',phone:'08044454637',zip:null,address:'福井市足羽1-6-22',pay:'bank',receive:null} },
{ id:'O38', plain:false, note:'親子で姓がちがう', ctx:'A', text:`2年2組 高木 ひまりちゃん DVD1枚 注文は別姓のお母さん、大谷 玲奈さん。090-4647-4838。学校。振込。`,
 t:{kids:[k('高木ひまり','2年2組',1)],dvd:1,bd:0,customer:'大谷玲奈',phone:'09046474838',zip:null,address:null,pay:'bank',receive:'school'} },
{ id:'O39', plain:false, note:'2枚目の話', ctx:'A', text:`4年3組 野口 晴 DVD1枚 2枚目が1,500円なら考えるとのこと、今回はとりあえず1枚 野口 里美 090-4849-5039 学校渡し 振込`,
 t:{kids:[k('野口晴','4年3組',1)],dvd:1,bd:0,customer:'野口里美',phone:'09048495039',zip:null,address:null,pay:'bank',receive:'school'} },
{ id:'O40', plain:false, note:'ひらがなばかり', ctx:'B', text:`もも組 わだ あおいくん、DVD１まい、わだ ゆきさん、でんわ09050515240、えんでうけとり、ふりこみ`,
 t:{kids:[k('わだあおい','もも組',1)],dvd:1,bd:0,customer:'わだゆき',phone:'09050515240',zip:null,address:null,pay:'bank',receive:'school'} },
{ id:'O41', plain:false, note:'あとでキャンセル', ctx:'A', cancel:true, text:`3年3組 平井 芽生 DVD1枚 平井 徹さん 080-5253-5441 → 12/27 キャンセルの電話あり`,
 t:{kids:[k('平井芽生','3年3組',1)],dvd:1,bd:0,customer:'平井徹',phone:'08052535441',zip:null,address:null,pay:null,receive:null} },
{ id:'O42', plain:false, note:'DVDではない', ctx:'A', text:`6年1組 石田 航 くん ブルーレイ1枚（DVDではない、念押しあり） 石田 順子 0776-54-5542 学校受け取り 銀行振込`,
 t:{kids:[k('石田航','6年1組',0,1)],dvd:0,bd:1,customer:'石田順子',phone:'0776545542',zip:null,address:null,pay:'bank',receive:'school'} },
{ id:'O43', plain:false, note:'もう振り込んだ', ctx:'C', text:`1年1組 上野 琴音 DVD2枚 上野 幸恵さん 090-5556-5743 〒910-0003 福井市松本3-5-7 郵送 支払いはもう振り込んだと言っている`,
 t:{kids:[k('上野琴音','1年1組',2)],dvd:2,bd:0,customer:'上野幸恵',phone:'09055565743',zip:'9100003',address:'福井市松本3-5-7',pay:'bank',receive:'mail'} },
{ id:'O44', plain:false, note:'2件の注文が1つのメモに', ctx:'A', multi:true, text:`本日2件
1件目 1年1組 柴田 光 DVD1枚 柴田 恵 090-5758-5944 学校 振込
2件目 2年2組 宮崎 空 DVD2枚 宮崎 亮 080-5960-6145 学校 現金`,
 t:{kids:[k('柴田光','1年1組',1),k('宮崎空','2年2組',2)],dvd:null,bd:0,customer:null,phone:null,zip:null,address:null,pay:null,receive:'school'}, ask:['customer','phone','pay'] },
{ id:'O45', plain:false, note:'漢数字の電話・番地', ctx:'A', text:`5年3組 酒井 紬さん、DVD一枚。ご注文は酒井 達也様。電話 〇九〇-六一六二-六三四五。〒910-3134 福井市中角町三十五の二 ハイツさかい一〇一。郵送。振込。`,
 t:{kids:[k('酒井紬','5年3組',1)],dvd:1,bd:0,customer:'酒井達也',phone:'09061626345',zip:'9103134',address:'福井市中角町三十五の二 ハイツさかい一〇一',pay:'bank',receive:'mail'} },
{ id:'O46', plain:false, note:'学校も行事もちがう', ctx:'A', mismatch:['school','event'], text:`北丘小学校 運動会のDVD
4年2組 工藤 光希
DVD 1枚
工藤 純子 090-6364-6546
学校 振込`,
 t:{kids:[k('工藤光希','4年2組',1)],dvd:1,bd:0,customer:'工藤純子',phone:'09063646546',zip:null,address:null,pay:'bank',receive:'school'} },
{ id:'O47', plain:false, note:'行事がちがう', ctx:'A', mismatch:['event'], text:`桜台小の音楽会のDVDを1枚。3年1組 内田 恵美里。内田 香さん 080-6566-6747 学校受取 振込`,
 t:{kids:[k('内田恵美里','3年1組',1)],dvd:1,bd:0,customer:'内田香',phone:'08065666747',zip:null,address:null,pay:'bank',receive:'school'} },
{ id:'O48', plain:false, note:'園がちがう', ctx:'B', mismatch:['school'], text:`ひかり保育園 ぞう組 島田 たいがくん DVD1枚 島田 美樹さん 090-6768-6948 園受取 振込`,
 t:{kids:[k('島田たいが','ぞう組',1)],dvd:1,bd:0,customer:'島田美樹',phone:'09067686948',zip:null,address:null,pay:'bank',receive:'school'} },
{ id:'O49', plain:false, note:'行事がちがう', ctx:'C', mismatch:['event'], text:`西山中の体育祭のブルーレイ1枚 2年2組 菊地 亮太 菊地 弘子 090-6970-7149 学校 現金`,
 t:{kids:[k('菊地亮太','2年2組',0,1)],dvd:0,bd:1,customer:'菊地弘子',phone:'09069707149',zip:null,address:null,pay:'cash',receive:'school'} },
{ id:'O50', plain:false, note:'学校も行事もちがう・クラスなし', ctx:'C', mismatch:['school','event'], text:`東光保育園の発表会DVD 宮本 ゆず 1枚 宮本 真理子 080-7172-7350 園で受け取り 振込`,
 t:{kids:[k('宮本ゆず',null,1)],dvd:1,bd:0,customer:'宮本真理子',phone:'08071727350',zip:null,address:null,pay:'bank',receive:'school'} },
];
