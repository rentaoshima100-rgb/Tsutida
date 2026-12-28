// 作った人が見ていない学校・園のメール 50通と、電話メモ 50件（2026-12-28。1回目の直しのあとに、別の人が文と正しい答えを先に決めたもの。学校名・人名・電話番号は架空）
/* eslint-disable */
type Mail = { id: string; plain: boolean; text: string; t: Record<string, any>; alt?: Record<string, any[]>; ask?: string[]; note?: string; [k: string]: unknown };
export const MAILS: Mail[] = [
{ id:'E01', plain:true, text:`つちだ映像 土田様

いつも大変お世話になっております。
桜台小学校で教頭をしております竹内です。

来月の学習発表会につきまして、今年もDVDの販売をお願いしたくご連絡しました。

・行事名　学習発表会
・開催日　令和9年1月23日（土）
・対象　　全学年
・販売開始　2月8日（月）
・申込締切　2月26日（金）
・価格　　DVD 1枚 2,500円（税込）、2枚目からは1,500円
・受け渡し　学校で担任から配布

ご不明な点がございましたらご連絡ください。
どうぞよろしくお願いいたします。`,
 t:{school:'桜台小学校',event:'学習発表会',date:'2027-01-23',start:'2027-02-08',end:'2027-02-26',grades:'all',dvd:true,bd:null,price:2500,bdPrice:null,second:1500,receive:['school']} },
{ id:'E02', plain:true, text:`土田さま

お世話になっております。若草幼稚園の園長の中村です。

2月20日（土）に生活発表会を行います。年少・年中・年長の全クラスが出ます。
DVDを1枚3,000円で販売していただけますでしょうか。ブルーレイは今回はなしでお願いします。
注文の受付は3月1日から3月14日まで、できあがったら園でお渡しください。

よろしくお願いいたします。`,
 t:{school:'若草幼稚園',event:'生活発表会',date:'2027-02-20',start:'2027-03-01',end:'2027-03-14',grades:'all',dvd:true,bd:false,price:3000,bdPrice:null,second:null,receive:['school']}, alt:{grades:[['年少','年中','年長']]} },
{ id:'E03', plain:true, text:`株式会社 ツチダ映像
ご担当者様

平素よりお世話になっております。西山中学校 教務の小林と申します。

10月30日（金）に行いました合唱コンクールの映像について、
DVDとBlu-rayの両方で販売をお願いいたします。

価格：DVD 2,800円　Blu-ray 3,500円
販売期間：2027年1月12日（火）～1月31日（日）
対象：1年生から3年生
お渡し方法：学校渡し、または郵送

以上、よろしくお願い申し上げます。

――――――――――――――
西山中学校　小林
TEL 0776-00-1111
――――――――――――――`,
 t:{school:'西山中学校',event:'合唱コンクール',date:'2026-10-30',start:'2027-01-12',end:'2027-01-31',grades:'all',dvd:true,bd:true,price:2800,bdPrice:3500,second:null,receive:['school','mail']}, alt:{grades:[['1年','2年','3年']]} },
{ id:'E04', plain:true, text:`土田様

こんにちは。ひかり保育園の主任の山口です。いつもありがとうございます。
今年度の卒園式の撮影・DVD販売のお願いです。

日時：3月20日（土）午前10時～
場所：当園ホール
対象：年長児（ぞう組 24名）
DVD：1枚 3,500円
販売開始：4月5日
締め切り：4月20日
受け取り：郵送（卒園しているため）

ご検討のほどよろしくお願いします。`,
 t:{school:'ひかり保育園',event:'卒園式',date:'2027-03-20',start:'2027-04-05',end:'2027-04-20',grades:['年長'],dvd:true,bd:null,price:3500,bdPrice:null,second:null,receive:['mail']} },
{ id:'E05', plain:true, text:`お世話になります。北丘小学校の運動会ですが、来年は6月5日（土）に決まりました。
雨天の場合は6月6日（日）に順延です。
DVDは例年どおり1枚2,000円、2枚目以降は1,000円でお願いします。
販売は6月21日から7月9日まで。
受け取りは学校でお願いいたします。
対象は全校児童です。
北丘小学校　教頭　藤田`,
 t:{school:'北丘小学校',event:'運動会',date:'2027-06-05',start:'2027-06-21',end:'2027-07-09',grades:'all',dvd:true,bd:null,price:2000,bdPrice:null,second:1000,receive:['school']} },
{ id:'E06', plain:true, text:`件名: 音楽会の撮影について（南条東小学校）

土田 様

お世話になっております。南条東小学校の事務、西川です。
下記のとおり音楽会を実施します。今回もDVD・ブルーレイの販売をお願いします。

　　　　　　　記
１　行事名　　校内音楽会
２　期　日　　令和９年２月１３日（土）
３　対　象　　３年生～６年生
４　販　売　　ＤＶＤ　２，５００円　／　ブルーレイ　３，０００円
５　受付期間　令和９年３月１日（月）～３月１９日（金）
６　受け渡し　学校にて配付
　　　　　　　　　　　　　　以上`,
 t:{school:'南条東小学校',event:'校内音楽会',date:'2027-02-13',start:'2027-03-01',end:'2027-03-19',grades:['3年','4年','5年','6年'],dvd:true,bd:true,price:2500,bdPrice:3000,second:null,receive:['school']}, alt:{event:['音楽会']} },
{ id:'E07', plain:true, text:`土田さん、こんばんは。みどり台こども園の保護者会の高橋です。
お遊戯会のDVDをお願いしたいです！
日にちは12月12日（土）で、もう終わっています。
注文は1月18日開始、2月5日締切でお願いします。
値段はDVD1枚2,700円、同じ家で2枚目を買う場合は2,000円。
受け取りは園で先生から渡してもらいます。
年中さんと年長さんだけの会でした。`,
 t:{school:'みどり台こども園',event:'お遊戯会',date:'2026-12-12',start:'2027-01-18',end:'2027-02-05',grades:['年中','年長'],dvd:true,bd:null,price:2700,bdPrice:null,second:2000,receive:['school']} },
{ id:'E08', plain:true, text:`ツチダ映像 御中

お世話になっております。
足羽南高等学校 吹奏楽部顧問の井上です。
第32回定期演奏会（3月27日・土）のDVD販売について、以下の内容でお願いできますでしょうか。

販売開始日　4月12日（月）
販売終了日　4月30日（金）
DVD　3,300円（税込）
ブルーレイ　3,800円（税込）
受取方法　郵送のみ

部員は1・2年生です。`,
 t:{school:'足羽南高等学校',event:'第32回定期演奏会',date:'2027-03-27',start:'2027-04-12',end:'2027-04-30',grades:['1年','2年'],dvd:true,bd:true,price:3300,bdPrice:3800,second:null,receive:['mail']}, alt:{event:['定期演奏会'],school:['足羽南高校']} },
{ id:'E09', plain:true, text:`お世話になっております。光陽中央小の山本です。
4月7日（水）の入学式を撮影していただけるとのこと、ありがとうございます。
対象は新1年生、DVDのみ、1枚2,000円で考えています。
受付は4月19日から5月7日、学校で受け取りにしてください。`,
 t:{school:'光陽中央小学校',event:'入学式',date:'2027-04-07',start:'2027-04-19',end:'2027-05-07',grades:['1年'],dvd:true,bd:false,price:2000,bdPrice:null,second:null,receive:['school']}, alt:{school:['光陽中央小']} },
{ id:'E10', plain:true, text:`土田様
お世話になっております、城北第二小学校の斎藤です。

６年生を送る会の映像販売の件です。
開催日は３月５日（金）。
対象は全学年になります。
DVD １枚 １，８００円
販売は３月１５日（月）スタート、３月３１日（水）まで。
受け渡しは学校渡しでお願いします。`,
 t:{school:'城北第二小学校',event:'6年生を送る会',date:'2027-03-05',start:'2027-03-15',end:'2027-03-31',grades:'all',dvd:true,bd:null,price:1800,bdPrice:null,second:null,receive:['school']} },
{ id:'E11', plain:true, text:`行事名	おんがくかい
園名	さくらんぼ保育園
開催日	2027/2/6
販売開始	2027/2/22
販売終了	2027/3/12
DVD	2800
Blu-ray	なし
2枚目	2000
対象	3歳児〜5歳児
受け取り	園で渡す`,
 t:{school:'さくらんぼ保育園',event:'おんがくかい',date:'2027-02-06',start:'2027-02-22',end:'2027-03-12',grades:['年少','年中','年長'],dvd:true,bd:false,price:2800,bdPrice:null,second:2000,receive:['school']} },
{ id:'E12', plain:true, text:`ツチダ映像さま

お世話になっております。鷹巣西中学校2年主任の大野です。
先月の修学旅行（11月18日〜20日）の記録映像をDVDにして、2年生の保護者に販売したいと考えています。
1枚3,000円、締切は1月29日（金）でお願いします。販売は1月15日（金）から始めてください。
完成品は学校あてにまとめて送っていただければ、こちらで生徒に渡します。`,
 t:{school:'鷹巣西中学校',event:'修学旅行',date:'2026-11-18',start:'2027-01-15',end:'2027-01-29',grades:['2年'],dvd:true,bd:null,price:3000,bdPrice:null,second:null,receive:['school']} },
{ id:'E13', plain:true, text:`東光保育園です。来年2月27日(土)の発表会、DVDお願いします。
1枚2,500円、2枚目1,500円。
3/8〜3/26で注文受付、受け取りは園です。対象は全園児。`,
 t:{school:'東光保育園',event:'発表会',date:'2027-02-27',start:'2027-03-08',end:'2027-03-26',grades:'all',dvd:true,bd:null,price:2500,bdPrice:null,second:1500,receive:['school']} },
{ id:'E14', plain:true, text:`ツチダ映像　土田 様

拝啓　時下ますますご清栄のこととお慶び申し上げます。
さて、本校第58回卒業証書授与式を下記のとおり挙行いたします。つきましては、記録映像の販売をお願いいたしたく存じます。

行事　　卒業証書授与式
日時　　令和9年3月12日（金）　午前9時30分開式
対象　　第3学年
販売品　DVD（3,000円）、Blu-ray（3,500円）
申込期間　令和9年3月23日（火）から4月9日（金）まで
受領方法　郵送

敬具
令和8年12月21日
大東中央中学校長　松田`,
 t:{school:'大東中央中学校',event:'卒業証書授与式',date:'2027-03-12',start:'2027-03-23',end:'2027-04-09',grades:['3年'],dvd:true,bd:true,price:3000,bdPrice:3500,second:null,receive:['mail']}, alt:{event:['第58回卒業証書授与式','卒業式']} },
{ id:'E15', plain:true, text:`土田さま

あおぞら幼稚園の川端です。先日はお電話ありがとうございました。
「げきあそび発表会」のご案内です。

開催日：1月30日（土）
販売期間：2月15日（月）〜2月28日（日）
価格：DVD 2,600円／ブルーレイ 3,200円
2枚目以降は各500円引き
対象：全クラス
受取：園でのお渡し

よろしくお願いいたします。

学校法人あおぞら学園　あおぞら幼稚園
〒910-0000 福井市中央9-9-9
電話 0776-00-2222（平日9:00〜17:00）`,
 t:{school:'あおぞら幼稚園',event:'げきあそび発表会',date:'2027-01-30',start:'2027-02-15',end:'2027-02-28',grades:'all',dvd:true,bd:true,price:2600,bdPrice:3200,second:2100,receive:['school']} },
{ id:'E16', plain:true, text:`お世話になってます。つくし野小の運動会DVDの件です。
運動会　5/29(土)
予備日　5/30(日)
DVD 2,200円
BD 2,700円
販売開始 6/14(月)
締切 7/2(金)
対象 全学年
渡し方 学校`,
 t:{school:'つくし野小学校',event:'運動会',date:'2027-05-29',start:'2027-06-14',end:'2027-07-02',grades:'all',dvd:true,bd:true,price:2200,bdPrice:2700,second:null,receive:['school']}, alt:{school:['つくし野小']} },
{ id:'E17', plain:true, text:`ツチダ映像 土田様

若狭台高校 生徒会担当の森です。
9月11日（土）・12日（日）の文化祭のステージ発表について、DVDの販売を依頼します。
対象は全校生徒。
価格は1枚3,000円、2枚目からは2,500円です。
10月1日販売開始、10月22日締切。
受け取りは学校または自宅への配送から選べるようにしてください。`,
 t:{school:'若狭台高校',event:'文化祭',date:'2027-09-11',start:'2027-10-01',end:'2027-10-22',grades:'all',dvd:true,bd:null,price:3000,bdPrice:null,second:2500,receive:['school','mail']}, alt:{school:['若狭台高等学校'],event:['文化祭のステージ発表','文化祭ステージ発表']} },
{ id:'E18', plain:true, text:`お世話になります。日之出小学校です。
持久走大会のDVD販売の詳細が決まりましたのでお知らせします。
■開催日 2027年2月4日（木）
■対象学年 4・5・6年生
■販売開始日 2027年2月15日（月）
■販売締切日 2027年3月1日（月）
■商品 DVDのみ
■金額 1,500円（2枚目以降1,000円）
■受取方法 学校で受け取り`,
 t:{school:'日之出小学校',event:'持久走大会',date:'2027-02-04',start:'2027-02-15',end:'2027-03-01',grades:['4年','5年','6年'],dvd:true,bd:false,price:1500,bdPrice:null,second:1000,receive:['school']} },
{ id:'E19', plain:true, text:`土田様

こんにちは、聖ルカ幼稚園の岡田です。
先日のクリスマス会（12月18日）ではお世話になりました。
DVDの注文受付を、1月12日から1月25日までの2週間でお願いしたいです。
お値段は昨年と同じ3,000円で。
対象は年長のみです。
園でまとめて受け取り、保護者にお配りします。`,
 t:{school:'聖ルカ幼稚園',event:'クリスマス会',date:'2026-12-18',start:'2027-01-12',end:'2027-01-25',grades:['年長'],dvd:true,bd:null,price:3000,bdPrice:null,second:null,receive:['school']} },
{ id:'E20', plain:true, text:`件名：【依頼】二分の一成人式 DVD販売

土田様
お世話になっております。松原台小学校4年担任の吉田です。
2月19日（金）に体育館で二分の一成人式を行います。
4年生の保護者向けに、DVDを1枚2,000円で販売していただきたいです。
販売開始は3月1日（月）、締切は3月12日（金）を希望します。
学校で子どもたちに配りますので、まとめて納品してください。`,
 t:{school:'松原台小学校',event:'二分の一成人式',date:'2027-02-19',start:'2027-03-01',end:'2027-03-12',grades:['4年'],dvd:true,bd:null,price:2000,bdPrice:null,second:null,receive:['school']}, alt:{event:['2分の1成人式']} },
{ id:'E21', plain:false, note:'引用に古い値', text:`土田様

ご返信ありがとうございます。
では、以下の内容で確定とさせてください。

・和田山小学校　学芸会
・2月11日（木・祝）開催
・DVD 2,400円、ブルーレイ 2,900円
・2枚目は半額
・受付 2月24日〜3月10日
・全学年
・学校渡し

長谷川

> 2026/12/24 14:05 ツチダ映像 <info@example.com>:
> 和田山小学校 長谷川様
> お見積りをお送りします。DVDは1枚2,600円、受付は3月1日からでいかがでしょうか。`,
 t:{school:'和田山小学校',event:'学芸会',date:'2027-02-11',start:'2027-02-24',end:'2027-03-10',grades:'all',dvd:true,bd:true,price:2400,bdPrice:2900,second:1200,receive:['school']} },
{ id:'E22', plain:true, text:`いつもお世話になっております。あさひ台幼稚園の中島です。
おゆうぎ会のDVDについてお願いします。

日程　　12月5日（土）済
値段　　DVD 2,900円
受付　　1月8日（金）から1月22日（金）
対象　　年少・年中
渡し方　園で手渡し

年長は別の日に行ったため今回は含みません。`,
 t:{school:'あさひ台幼稚園',event:'おゆうぎ会',date:'2026-12-05',start:'2027-01-08',end:'2027-01-22',grades:['年少','年中'],dvd:true,bd:null,price:2900,bdPrice:null,second:null,receive:['school']} },
{ id:'E23', plain:true, text:`土田さん

お疲れさまです。勝山北部小の田辺です。
1月28日（木）にスキー教室があります。5、6年生が参加します。
その様子をDVDにして売ってほしいという声がPTAから出ています。
値段は1枚1,800円、2枚目は1,200円くらいでどうでしょう。
申し込みは2月8日〜2月19日、受け取りは学校でお願いします。`,
 t:{school:'勝山北部小学校',event:'スキー教室',date:'2027-01-28',start:'2027-02-08',end:'2027-02-19',grades:['5年','6年'],dvd:true,bd:null,price:1800,bdPrice:null,second:1200,receive:['school']}, alt:{school:['勝山北部小']} },
{ id:'E24', plain:true, text:`ツチダ映像 様
たんぽぽ保育園、卒園式の件
3/25(木) 10:00〜 年長さん
DVDとブルーレイ両方
DVD3000円 ブルーレイ3500円 2枚目からどちらも2000円
販売 4/1〜4/15
郵送で各家庭へ
よろしくお願いします 園長 野村`,
 t:{school:'たんぽぽ保育園',event:'卒園式',date:'2027-03-25',start:'2027-04-01',end:'2027-04-15',grades:['年長'],dvd:true,bd:true,price:3000,bdPrice:3500,second:2000,receive:['mail']} },
{ id:'E25', plain:true, text:`土田様

お世話になっております。三国原中学校の音楽科、石井です。
来年度の話で恐縮ですが、合唱祭の日程が決まりましたのでご連絡します。

合唱祭　2027年10月29日（金）　市民文化会館 大ホール
対象　全学年
DVD 2,500円　ブルーレイ 3,000円
販売開始 2027年11月15日（月）
注文締切 2027年12月3日（金）
受け取り 学校

その他は去年と同じで結構です。`,
 t:{school:'三国原中学校',event:'合唱祭',date:'2027-10-29',start:'2027-11-15',end:'2027-12-03',grades:'all',dvd:true,bd:true,price:2500,bdPrice:3000,second:null,receive:['school']} },
{ id:'E26', plain:true, text:`こんにちは！すみれこども園の職員の小川です。
和太鼓発表会、無事に終わりました。ありがとうございました（11月28日土曜）。
販売の件ですが、
1/20から受付スタート、2/3まで。
DVDが2,300円。Blu-rayは出しません。
年長クラスの保護者だけにご案内します。
できあがったら園に届けてもらえれば配ります。`,
 t:{school:'すみれこども園',event:'和太鼓発表会',date:'2026-11-28',start:'2027-01-20',end:'2027-02-03',grades:['年長'],dvd:true,bd:false,price:2300,bdPrice:null,second:null,receive:['school']} },
{ id:'E27', plain:true, text:`土田様

お世話になっております。
瑞穂が丘小学校 PTA会長の堀です。

開校50周年記念式典の映像販売をお願いいたします。
式典は令和8年11月7日（土）に終了しております。
価格は1枚3,500円（税込・DVD）。
受付開始は令和9年1月18日（月）、受付終了は令和9年2月12日（金）です。
受け取り方法は、学校での受け取りか、郵送（送料は購入者負担）のどちらか。
対象は全学年の家庭です。`,
 t:{school:'瑞穂が丘小学校',event:'開校50周年記念式典',date:'2026-11-07',start:'2027-01-18',end:'2027-02-12',grades:'all',dvd:true,bd:null,price:3500,bdPrice:null,second:null,receive:['school','mail']}, alt:{event:['50周年記念式典']} },
{ id:'E28', plain:true, text:`お世話になっております。木の芽保育園の佐々木です。
来年3月6日（土）の「おおきくなったね会」の件、内容をまとめました。

DVD価格：2,500円
販売開始：3月22日（月）
販売締切：4月2日（金）
対象：全園児（0歳児〜5歳児）
受取：園`,
 t:{school:'木の芽保育園',event:'おおきくなったね会',date:'2027-03-06',start:'2027-03-22',end:'2027-04-02',grades:'all',dvd:true,bd:null,price:2500,bdPrice:null,second:null,receive:['school']} },
{ id:'E29', plain:false, note:'締切の訂正', text:`土田様
たびたびすみません、川西小学校の橋本です。
先ほどのメールで学習発表会のDVD締切を2月12日と書きましたが、2月19日の間違いでした。
開催日は1月16日（土）、販売開始は2月1日で変わりありません。
値段も1枚2,500円のままです。`,
 t:{school:'川西小学校',event:'学習発表会',date:'2027-01-16',start:'2027-02-01',end:'2027-02-19',grades:null,dvd:true,bd:null,price:2500,bdPrice:null,second:null,receive:null} },
{ id:'E30', plain:false, note:'行事が2つ', ask:['event','date','price'], text:`土田様
お世話になっております。こばと幼稚園です。
年度末の行事が2つあります。
①おわかれ会　3月3日（水）　年長　DVD2,000円
②卒園式　3月18日（木）　年長　DVD3,000円
どちらも販売は4月1日から4月16日、郵送でお願いします。`,
 t:{school:'こばと幼稚園',event:null,date:null,start:'2027-04-01',end:'2027-04-16',grades:['年長'],dvd:true,bd:null,price:null,bdPrice:null,second:null,receive:['mail']} },
{ id:'E31', plain:false, note:'日が決まっていない・値段もあやふや', ask:['date','price'], text:`お世話になっております。豊浜小学校の荒木です。
来年の運動会のDVD、またお願いしたいのですが、日程がまだ5月22日か29日かで決まっておりません。
値段は去年と同じでお願いします。確か2,500円でしたか…。
決まりましたらまたご連絡します。`,
 t:{school:'豊浜小学校',event:'運動会',date:null,start:null,end:null,grades:null,dvd:true,bd:null,price:null,bdPrice:null,second:null,receive:null} },
{ id:'E32', plain:false, note:'句読点なしの話しことば', text:`つちださん どうもー あけぼの保育園の林です
運動会のやつなんですけど 10月3日のね
DVD1枚2500円でいいって園長が言ってます
注文は年明け1月11日からにして 月末で締めちゃってください
渡すのはこっちでやるんで園に持ってきてもらえれば`,
 t:{school:'あけぼの保育園',event:'運動会',date:'2026-10-03',start:'2027-01-11',end:'2027-01-31',grades:null,dvd:true,bd:null,price:2500,bdPrice:null,second:null,receive:['school']} },
{ id:'E33', plain:false, note:'昨年の値段と今年の値段', text:`土田様
いつもお世話になっております。東雲中学校の菅原です。
昨年は1枚2,800円でしたが、今年は3,000円に上げさせてください。ブルーレイは昨年の3,300円のまま据え置きます。
文化発表会は11月6日（金）に開催済みです。
受付は1月13日（水）〜1月27日（水）。
対象は全学年、受け渡しは学校です。`,
 t:{school:'東雲中学校',event:'文化発表会',date:'2026-11-06',start:'2027-01-13',end:'2027-01-27',grades:'all',dvd:true,bd:true,price:3000,bdPrice:3300,second:null,receive:['school']} },
{ id:'E34', plain:false, note:'まぎらわしい日付が並ぶ', text:`ツチダ映像 土田様

春日が丘小学校の事務、村田です。
6年生の卒業記念公演（2月6日・土）について。

映像確認（校内）　2月18日
注文受付開始　　　2月22日
注文締切　　　　　3月8日
入金期限　　　　　3月12日
納品予定　　　　　3月19日

DVD 3,000円／BD 3,500円。校内で配布します。`,
 t:{school:'春日が丘小学校',event:'卒業記念公演',date:'2027-02-06',start:'2027-02-22',end:'2027-03-08',grades:['6年'],dvd:true,bd:true,price:3000,bdPrice:3500,second:null,receive:['school']}, alt:{event:['6年生の卒業記念公演']} },
{ id:'E35', plain:false, note:'前の学校の名前が出る', text:`土田様
お世話になります。光が丘小学校（前任校：北星小学校）の柴田です。4月に異動しました。
今度は光が丘小の音楽発表会でお世話になります。
2月25日（木）開催、全学年、DVD 2,500円。
3月8日〜3月22日で受付をお願いします。
学校で渡します。`,
 t:{school:'光が丘小学校',event:'音楽発表会',date:'2027-02-25',start:'2027-03-08',end:'2027-03-22',grades:'all',dvd:true,bd:null,price:2500,bdPrice:null,second:null,receive:['school']} },
{ id:'E36', plain:false, note:'受け取り方で値段がちがう', text:`土田様

城山台中学校の三浦です。
立志式（2月3日・水）のDVD販売です。
・学校受け取り　2,500円
・郵送　2,900円（送料込み）
・2枚目は学校受け取りのみ1,500円
販売開始 2/15　締切 2/28
2年生対象。`,
 t:{school:'城山台中学校',event:'立志式',date:'2027-02-03',start:'2027-02-15',end:'2027-02-28',grades:['2年'],dvd:true,bd:null,price:2500,bdPrice:null,second:1500,receive:['school','mail']} },
{ id:'E37', plain:false, note:'ブルーレイの取り消し・締切は日だけ', text:`土田様
お世話になっております。みなみ風幼稚園の坂本です。
先日ブルーレイも、とお伝えしましたが、希望者が少ないためDVDだけにします。
音楽リズム発表会は2月13日です。年中・年長が出ます。
DVDは2,800円、3月1日受付開始、15日締切でお願いします。
受け取りは園で。`,
 t:{school:'みなみ風幼稚園',event:'音楽リズム発表会',date:'2027-02-13',start:'2027-03-01',end:'2027-03-15',grades:['年中','年長'],dvd:true,bd:false,price:2800,bdPrice:null,second:null,receive:['school']} },
{ id:'E38', plain:false, note:'郵送はやめる', text:`こんにちは。清流小の上田です。
ふるさと祭り（校内行事）のDVDですが、郵送はやめて学校渡しだけにしたいです。
去年、住所まちがいが多かったので。
日にちは11月21日（土）に終わっています。
1枚2,000円、2枚目以降1,500円。
販売は1月25日(月)〜2月8日(月)。
全学年です。`,
 t:{school:'清流小学校',event:'ふるさと祭り',date:'2026-11-21',start:'2027-01-25',end:'2027-02-08',grades:'all',dvd:true,bd:null,price:2000,bdPrice:null,second:1500,receive:['school']}, alt:{school:['清流小']} },
{ id:'E39', plain:false, note:'締切が期間で書いてある', text:`土田様
お世話になっております。栄南小学校の平野です。
学校公開日の創作ダンス発表（1月22日・金）を撮っていただく件ですが、
販売開始は2月1日（月）、期間は3週間でお願いします。
対象は3年生。値段は2,000円。DVDのみ。学校で渡してください。`,
 t:{school:'栄南小学校',event:'創作ダンス発表',date:'2027-01-22',start:'2027-02-01',end:'2027-02-21',grades:['3年'],dvd:true,bd:false,price:2000,bdPrice:null,second:null,receive:['school']}, alt:{end:['2027-02-22'],event:['創作ダンス発表会','学校公開日の創作ダンス発表']} },
{ id:'E40', plain:false, note:'期間があいまい', ask:['start','end'], text:`お世話になっております。円山西小学校1年2組担任の青木です。
学年の「あきまつり」（11月13日・金）の様子をDVDにできますか。
1年生全クラスが対象です。1枚1,500円くらいでお願いできると助かります。
1月中に販売して、2月の学級懇談で渡せたらと思っています。`,
 t:{school:'円山西小学校',event:'あきまつり',date:'2026-11-13',start:null,end:null,grades:['1年'],dvd:true,bd:null,price:1500,bdPrice:null,second:null,receive:['school']} },
{ id:'E41', plain:false, note:'お礼のメール。入れるものがほとんどない', text:`土田様
先日は発表会の撮影、ありがとうございました。
子どもたちも映像を楽しみにしています。
DVDの見本は1月15日ごろ届くとのこと、承知いたしました。
寒い日が続きますので、どうぞご自愛ください。
なかよし保育園　今井`,
 t:{school:'なかよし保育園',event:'発表会',date:null,start:null,end:null,grades:null,dvd:true,bd:null,price:null,bdPrice:null,second:null,receive:null} },
{ id:'E42', plain:false, note:'2日に分かれる', text:`土田様

桃山第一小学校の遠藤です。
学習発表会は2日に分かれます。
　1月29日（金）　1・2・3年生
　1月30日（土）　4・5・6年生
DVDは2日分を1枚にまとめて2,800円でお願いします。
受付 2/15〜3/5、学校渡し。`,
 t:{school:'桃山第一小学校',event:'学習発表会',date:'2027-01-29',start:'2027-02-15',end:'2027-03-05',grades:'all',dvd:true,bd:null,price:2800,bdPrice:null,second:null,receive:['school']}, alt:{grades:[['1年','2年','3年','4年','5年','6年']]} },
{ id:'E43', plain:false, note:'漢数字', text:`ツチダ映像株式会社　御中

初冬の候、貴社ますますご発展のこととお喜び申し上げます。平素は本園の教育活動にご理解とご協力を賜り、厚く御礼申し上げます。

さて、来る令和九年二月二十日（土曜日）、本園遊戯室におきまして「第四十回おひさま発表会」を開催いたします。つきましては例年同様、記録用DVDの作成および保護者への頒布をお願いしたく存じます。頒布価格は一枚三千円、申込受付は三月一日より三月十五日までといたしたく、お渡しは園にて行います。

何卒よろしくお願い申し上げます。

学校法人日向学園　日向幼稚園　園長　日向`,
 t:{school:'日向幼稚園',event:'第四十回おひさま発表会',date:'2027-02-20',start:'2027-03-01',end:'2027-03-15',grades:null,dvd:true,bd:null,price:3000,bdPrice:null,second:null,receive:['school']}, alt:{event:['おひさま発表会','第40回おひさま発表会']} },
{ id:'E44', plain:false, note:'英語まじり', text:`土田様　お世話になります。グローバルキッズ保育園のスミスです。
Winter Concert（1月22日金曜日）のDVDのorderをおねがいします。
Sales start: 2/1
Sales end: 2/14
Price: DVD ¥3,000 / Blu-ray ¥3,600
Pick up: at school
Class: 年長 and 年中`,
 t:{school:'グローバルキッズ保育園',event:'Winter Concert',date:'2027-01-22',start:'2027-02-01',end:'2027-02-14',grades:['年中','年長'],dvd:true,bd:true,price:3000,bdPrice:3600,second:null,receive:['school']} },
{ id:'E45', plain:false, note:'日の変更（AからBに・AではなくB）', text:`土田様
お世話になっております。宝永台小学校の前田です。
全校合唱のDVDの件、編集が延びているとのことで、販売開始を1月15日から1月29日に変更してください。締切も2月5日ではなく2月19日にします。
なお開催日は12月4日（金）、1枚2,200円です。`,
 t:{school:'宝永台小学校',event:'全校合唱',date:'2026-12-04',start:'2027-01-29',end:'2027-02-19',grades:null,dvd:true,bd:null,price:2200,bdPrice:null,second:null,receive:null} },
{ id:'E46', plain:false, note:'小中合同', ask:['school'], text:`土田様
浜町小学校・浜町中学校（小中一貫）の池田です。
小中合同の音楽祭が2月7日（日）にあります。
小学生も中学生も全員出ます。
DVD 2,500円、ブルーレイ 3,000円、2枚目はそれぞれ500円引き。
2月22日受付開始、3月7日締切。学校で渡してください。`,
 t:{school:null,event:'音楽祭',date:'2027-02-07',start:'2027-02-22',end:'2027-03-07',grades:'all',dvd:true,bd:true,price:2500,bdPrice:3000,second:2000,receive:['school']}, alt:{event:['小中合同音楽祭','小中合同の音楽祭']} },
{ id:'E47', plain:false, note:'2枚組', text:`土田さん、松風幼稚園の原です。
生活発表会のDVD、今回は長いので2枚組になりますよね。2枚組で1セット3,800円にしてください。
追加のセットは3,000円で。
2月28日（日）開催、販売は3月15日〜3月28日。全園児。園渡し。`,
 t:{school:'松風幼稚園',event:'生活発表会',date:'2027-02-28',start:'2027-03-15',end:'2027-03-28',grades:'all',dvd:true,bd:null,price:3800,bdPrice:null,second:3000,receive:['school']} },
{ id:'E48', plain:false, note:'とても短い', text:`北陽台小 津田です
卒業式 3/17 水
DVD 2500 BD 3000
6年
3/29-4/12
郵送`,
 t:{school:'北陽台小学校',event:'卒業式',date:'2027-03-17',start:'2027-03-29',end:'2027-04-12',grades:['6年'],dvd:true,bd:true,price:2500,bdPrice:3000,second:null,receive:['mail']}, alt:{school:['北陽台小']} },
{ id:'E49', plain:false, note:'先週の金曜日・7日から20日', text:`お世話になっております。夕陽ヶ丘こども園の浅野です。
先週の金曜日に行ったもちつき大会の写真とDVDの販売をお願いできますか。
DVDは1枚1,000円、販売は年明け、7日から20日まで。
年長・年中・年少みんな写っています。受け取りは園で大丈夫です。`,
 t:{school:'夕陽ヶ丘こども園',event:'もちつき大会',date:'2026-12-25',start:'2027-01-07',end:'2027-01-20',grades:'all',dvd:true,bd:null,price:1000,bdPrice:null,second:null,receive:['school']}, alt:{grades:[['年少','年中','年長']]} },
{ id:'E50', plain:false, note:'引用に本体、返信は締切だけ変更', text:`承知しました。締切だけ3月12日に変更でお願いします。ほかは下のとおりで大丈夫です。
錦町小学校　大塚

-----Original Message-----
From: ツチダ映像
Sent: Friday, December 25, 2026 10:12 AM
To: 大塚先生
Subject: 音楽集会DVDの内容確認

錦町小学校 大塚先生
下記の内容で進めてよろしいでしょうか。
行事名：音楽集会
開催日：2月10日（水）
販売開始：2月24日（水）
締切：3月5日（金）
DVD：1枚 2,000円（2枚目以降 1,200円）
対象：全学年
受け渡し：学校`,
 t:{school:'錦町小学校',event:'音楽集会',date:'2027-02-10',start:'2027-02-24',end:'2027-03-12',grades:'all',dvd:true,bd:null,price:2000,bdPrice:null,second:1200,receive:['school']} },
];
