const { app, Tray, Menu, nativeImage, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const QRCode = require('qrcode');

// Expressサーバーを定義したモジュールを読み込み
const startServer = require('./server.js');

let tray = null;
let mainWindow = null;

const PORT = 58282;

// --- ローカルIPアドレスを取得する関数 ---
function getLocalIp() {
    const interfaces = os.networkInterfaces();
    for (const devName in interfaces) {
        const iface = interfaces[devName];
        for (let i = 0; i < iface.length; i++) {
            const alias = iface[i];
            // IPv4 かつ 内部アドレス(127.0.0.1)でないものを探す
            if (alias.family === 'IPv4' && alias.address !== '127.0.0.1' && !alias.internal) {
                return alias.address;
            }
        }
    }
    return 'localhost';
}

/**
 * アプリの二重起動を防止
 * すでにインスタンスが実行されている場合は、新しい方を即座に終了させる
 */
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
    app.quit();
}

/**
 * 開発環境かビルド済み環境かを判定
 * app.isPackaged が true なら .exe 化された本番環境
 */
const isDev = !app.isPackaged;

app.whenReady().then(async () => {
    const localIp = getLocalIp();
    const url = `http://${localIp}:${PORT}`;

    /**
     * 書き込み可能な保存先パスの設定
     * 開発時: プロジェクトフォルダ内の public
     * 本番時: Windowsの AppData フォルダ（読み書きがOSに許可されている場所）
     */
    const writablePublicPath = isDev ? path.join(__dirname, 'public') : path.join(app.getPath('userData'), 'public');

    // 保存用フォルダが存在しない場合は再帰的に作成
    if (!fs.existsSync(writablePublicPath)) {
        fs.mkdirSync(writablePublicPath, { recursive: true });
    }

    /**
     * Expressサーバーの起動
     * 取得した「書き込み可能なパス」を引数として渡す
     */
    startServer(writablePublicPath);

    /**
     * ダミーのウィンドウ生成
     * Electronは「ウィンドウが一つ以上ある」か「メインプロセスが活動中」でないと終了してしまうため、
     * 画面を表示させない(show: false)ウィンドウを内部的に保持する。
     */
    mainWindow = new BrowserWindow({
        show: false, // ユーザーには見せない
    });

    /**
     * タスクトレイ（システムトレイ）アイコンの設定
     */
    const iconPath = path.join(__dirname, 'icon.png');
    const icon = nativeImage.createFromPath(iconPath);
    tray = new Tray(icon);

    // --- QRコードをコンソールに表示（開発用） ---
    QRCode.toString(url, { type: 'terminal', small: true }, (err, qr) => {
        console.log(`アクセス用URL: ${url}`);
        console.log(qr);
    });

    /**
     * タスクトレイを右クリックした時のメニュー
     */
    const contextMenu = Menu.buildFromTemplate([
        { label: `接続先: ${url}`, enabled: false }, // 情報を表示
        {
            label: 'QRコードを表示',
            click: () => showQRWindow(url),
        },
        { type: 'separator' },
        {
            label: 'ブラウザで開く',
            click: () => {
                // OSの標準ブラウザでローカルサーバーURLを開く
                require('electron').shell.openExternal(url);
            },
        },
        { type: 'separator' }, // 区切り線
        {
            label: '終了',
            click: () => {
                // app.quit() を呼ぶ前に終了フラグを立てる（後述のwindow-all-closed対策）
                app.isQuitting = true;
                app.quit();
            },
        },
    ]);

    // トレイアイコンにマウスホバーした時のテキスト
    tray.setToolTip('iTunes Player Server');
    // メニューをトレイに紐付け
    tray.setContextMenu(contextMenu);

    /**
     * Windows通知（バルーン通知）の表示
     * 起動に成功したことをユーザーに知らせる
     */
    tray.displayBalloon({
        title: 'iTunes Server',
        content: 'タスクトレイで実行中です',
    });
});

/**
 * QRコードを表示するためのウィンドウ
 * @param {string} url - 接続先のURL文字列
 */
async function showQRWindow(url) {
    // QRコードの画像データ(DataURL)を作成
    const qrDataUrl = await QRCode.toDataURL(url);

    let qrWin = new BrowserWindow({
        width: 320,
        height: 420,
        title: 'スマホで接続',
        autoHideMenuBar: true,
        resizable: false, // サイズ固定
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
        },
    });

    // 特殊文字（#など）がURLとして解釈されないよう、HTML全体をBase64化するか
    // あるいは単純なHTML文字列として読み込ませます。
    const htmlContent = `
        <!DOCTYPE html>
        <html>
        <head>
            <meta charset="UTF-8">
            <style>
                body {
                    text-align: center;
                    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
                    background: #ffffff;
                    margin: 0;
                    padding: 20px;
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                    justify-content: center;
                }
                .container { border: 1px solid #eee; padding: 20px; border-radius: 12px; box-shadow: 0 4px 12px rgba(0,0,0,0.1); }
                h3 { margin-top: 0; color: #333; font-size: 16px; }
                img { width: 200px; height: 200px; margin: 10px 0; }
                .url-text { word-break: break-all; font-size: 12px; color: #666; background: #f8f8f8; padding: 8px; border-radius: 4px; }
            </style>
        </head>
        <body>
            <div class="container">
                <h3>iTunes Remote 接続</h3>
                <img src="${qrDataUrl}" />
                <p class="url-text">${url}</p>
                <p style="font-size: 10px; color: #999;">同じWi-Fiに接続してください</p>
            </div>
        </body>
        </html>
    `;

    // data:text/html,${htmlContent} だと失敗しやすいため、
    // URLエンコードを確実に行うか、直接ロードします。
    qrWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(htmlContent)}`);

    // ウィンドウが閉じられたら参照を破棄
    qrWin.on('closed', () => {
        qrWin = null;
    });
}

/**
 * ウィンドウがすべて閉じられた時のイベント
 * 通常のアプリはここで終了するが、常駐アプリの場合は
 * プロセスを維持してタスクトレイでの動作を継続させる。
 */
app.on('window-all-closed', (e) => {
    // macOS(darwin)以外では、ウィンドウを閉じてもアプリを終了させない
    if (process.platform !== 'darwin') {
        // 何もしない
    }
});
