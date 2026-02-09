const fs = require('fs');
const path = require('path');
const winax = require('winax'); // WindowsのCOMコンポーネントを操作するためのライブラリ
const express = require('express');

const app = express();
const PORT = 58282;

// ElectronのuserDataフォルダなど、実行時に外部から指定される書き込み可能なパス
let publicPath = '';
// 前回のトラック情報を保持（曲が変わった時だけアートワークを更新するため）
let previousTrackId = null;

/**
 * アートワークが存在しない時、またはエラー時にクライアント側で
 * 読み込みエラー（404）を出さないための1px透明画像（Base64）
 */
const defaultArtwork = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVQYV2NgAAIAAAUAAarVyFEAAAAASUVORK5CYII=';

/**
 * iTunesから現在の再生情報を取得し、必要に応じてアートワークを書き出す関数
 */
function getItunesStatus() {
    try {
        // iTunesのCOMオブジェクトを作成
        const iTunesApp = new winax.Object('iTunes.Application');
        const track = iTunesApp.CurrentTrack;

        // 何も再生されていない場合のレスポンス
        if (!track) return { state: 'stopped', title: '再生停止中', artist: '', album: '', artworkUrl: defaultArtwork };

        // ファイル名として使用できない禁止文字をサニタイズ（空文字に置換）
        const safeTitle = track.Name.replace(/[\\/:*?"<>|]/g, '');
        const safeArtist = track.Artist.replace(/[\\/:*?"<>|]/g, '');
        // 曲名とアーティストを組み合わせて一意のIDを作成
        const currentId = `${safeTitle}_${safeArtist}`;

        const artworkFileName = 'artwork.jpg';
        const fullPath = path.join(publicPath, artworkFileName);

        // トラックが変わった場合のみ、新しいアートワークをファイルに保存
        if (currentId !== previousTrackId) {
            console.log(`Now Playing: ${track.Name}`);
            if (track.Artwork.Count > 0) {
                const artwork = track.Artwork.Item(1);
                // 指定された書き込み可能パス（AppData等）に保存
                artwork.SaveArtworkToFile(fullPath);
            }
            previousTrackId = currentId;
        }

        // ファイルが存在するか確認（存在しない場合はdefaultArtworkを使用）
        const hasArtwork = track.Artwork.Count > 0;

        /**
         * ブラウザのキャッシュ対策:
         * ファイル名が常に 'artwork.jpg' 固定だとブラウザが画像を更新してくれないため、
         * 末尾に ?id=曲情報 を付与して「別のURL」として認識させる。
         */
        const artworkUrl = hasArtwork ? `/${artworkFileName}?id=${encodeURIComponent(currentId)}` : defaultArtwork;

        return {
            title: track.Name,
            artist: track.Artist,
            album: track.Album,
            duration: track.Duration,
            position: iTunesApp.PlayerPosition,
            playerState: iTunesApp.PlayerState, // 1:再生中, 0:停止, 2:一時停止
            artworkUrl: artworkUrl,
        };
    } catch (error) {
        // iTunesが起動していない、または通信エラー時の詳細を返す
        console.error('iTunes connection error:', error.message);
        return {
            state: 'error',
            message: error.message,
            stack: error.stack,
        };
    }
}

/**
 * メインプロセス(main.js)から呼び出されるサーバー起動用モジュール
 * @param {string} writablePath - Electronから渡される書き込み可能な公共フォルダパス
 */
module.exports = (writablePath) => {
    publicPath = writablePath;

    /**
     * Expressの設定
     */

    // アートワークが保存される外部フォルダを静的ファイルの配信元に設定
    app.use(express.static(publicPath));

    // index.htmlはビルド後も app.asar 内にあるため、__dirname（このファイルの場所）を基準に配信
    app.get('/', (req, res) => {
        res.sendFile(path.join(__dirname, 'index.html'));
    });

    // クライアント側（JS）から1秒ごとに叩かれるAPIエンドポイント
    app.get('/api/status', (req, res) => {
        res.json(getItunesStatus());
    });

    app.listen(PORT, () => {
        console.log(`Server running with writable path: ${publicPath}`);
    });
};
