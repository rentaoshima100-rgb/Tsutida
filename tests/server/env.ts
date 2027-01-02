import { existsSync } from "node:fs";

// サーバーの処理（注文・決済の通知・定期処理）のテストの準備。world.ts がいちばん先に読み込む。
// ローカルの Supabase に本当に読み書きし、決済はテスト用の偽物に、メールは「記録だけ」にする
if (existsSync(".env.local")) process.loadEnvFile(".env.local");
// ほかの作業と重ならない DB で動かしたいときは、つなぎ先を変えられる
if (process.env.TEST_SERVER_SUPABASE_URL) process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.TEST_SERVER_SUPABASE_URL;
if (process.env.TEST_SERVER_SECRET_KEY) process.env.SUPABASE_SECRET_KEY = process.env.TEST_SERVER_SECRET_KEY;
process.env.PAYMENT_GATEWAY = "fake";
process.env.MAIL_TRANSPORT = "log";
// サーバーのテストは、お試しモードではなく本番と同じ道筋を確かめる。
// 開発者の .env.local に DEMO_MODE=1 が入っていても、テストの結果が変わらないようにする（決済・メールと同じあつかい）
process.env.DEMO_MODE = "";
if (!/127\.0\.0\.1|localhost/.test(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "")) throw new Error("ローカルの Supabase 以外では動かさない");
