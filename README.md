# MAGI Board

Bilgisayarındaki **Claude Code** oturumlarını, ajanlarını ve kullanım limitlerini *Neon Genesis Evangelion* NERV / MAGI arayüzü tarzında gösteren bir macOS masaüstü paneli.

Tauri 2 (Rust) + React 19 + TypeScript ile yazıldı. Hiçbir sunucuya bağlanmaz; yalnızca `~/.claude` altındaki yerel dosyaları okur.

## Özellikler

- **Oturum listesi (搭乗者名簿):** Bilgisayardaki tüm Claude Code oturumları; canlı olanlar üstte, durumları (稼働中 ACTIVE, 待機 IDLE, 要承認 WAITING, 休止 OFFLINE), model, token ve bağlam doluluğu ile. Arama ve CANLI/TÜMÜ filtresi.
- **Ajan topolojisi (作戦配置図):** Seçili oturumun ana ajanı ve alt ajanları altıgen node'lar olarak: ana ajan **MELCHIOR**, alt ajanlar **BALTHASAR**, **CASPER**, ardından melek isimleri (SACHIEL, SHAMSHEL, RAMIEL …). İç içe alt ajanlar kendi ebeveynlerine bağlanır.
  - Turuncu yanıp sönen: çalışıyor · kırmızı: onay bekliyor · yeşil: tamamlandı · gri: kapalı.
  - Alt ajan durumu gerçek bitiş işaretlerinden okunur; uzun süren araç çağrılarında ajan yanlışlıkla boşta görünmez ("uzun iş · N dk sessiz").
- **iTerm2 entegrasyonu:** Node'a ya da oturuma **çift tıkla**: canlıysa iTerm'deki sekmesine geçer, kapalıysa `claude --resume` ile yeni bir iTerm penceresinde açılır. **AYARLI…** ile model seçerek ya da `--fork-session` ile kopya olarak başlatılabilir.
- **Onay paneli:** Bir oturum seçim ya da izin beklediğinde (AskUserQuestion, Bash izni …) ekranın ortasında kırmızı bir panel açılır. Soru iTerm ekranından okunur, seçtiğin cevap oturuma tuş olarak gönderilir; "Type something" gibi serbest metin seçenekleri de desteklenir.
- **Devir notlu kapanış (終了手順):** Canlı bir oturumda **⏻ KAPAT** → Claude'a `[KAPANIŞ]` mesajı gider, devir notunu `<proje>/.ajan-ortami/DEVIR.md` sonuna yazar (Yapılanlar · Değişen dosyalar · Yarım kalanlar · Sıradaki) ve `DEVIR-TAMAM` satırıyla bitirir; uygulama bunu görünce `/exit` gönderir ve sürecin kapandığını doğrular. İlerleme sağ altta görünür, iptal edilebilir. Oturum boştayken **NOTSUZ KAPAT** da var. `.ajan-ortami/` git deposunda `.git/info/exclude`'a eklenir.
- **Devir notundan devam:** Projede devir notu varsa başlatma penceresinde "Devir notundan yeni oturum" seçeneği çıkar: yeni bir konuşma açılır ve Claude son notu okuyup kaldığı yerden devam eder.
- **Kullanım paneli (活動限界):** 5 saatlik ve 7 günlük limit yüzdeleri ve sıfırlanma süreleri; 5 saat / bugün / 7 gün token dökümü (girdi, çıktı, cache), model dağılımı, son 24 saat grafiği.
- **Türkçe / İngilizce:** Üst bardaki **TR | EN** düğmesiyle arayüz dili değişir; hata mesajları, menüler ve Claude'a gönderilen kapanış/devam istemleri de seçilen dile uyar. İlk açılışta sistem dili Türkçe değilse İngilizce gelir.
- **MAGI oylaması:** Üst barda MELCHIOR (5 saatlik limit), BALTHASAR (7 günlük limit) ve CASPER (onay bekleyen oturum yok) oyları: limitler %85 altında 承認, %85–95 arasında sarı 警告 WARNING, %95 ve üstünde 否定; genel karar 可決 / 警告 / 否決.

## Gereksinimler

- macOS (Apple Silicon ya da Intel)
- [iTerm2](https://iterm2.com) (oturumları açmak ve onay paneli için; Terminal.app'te yalnızca sekmeye geçiş çalışır)
- [Claude Code](https://docs.claude.com/en/docs/claude-code) CLI (`claude` komutu PATH'te)
- Node.js 20+
- Rust (stable) ve Xcode Command Line Tools
- `jq` (statusline kancası için)

```sh
xcode-select --install                                         # Command Line Tools
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh # Rust
brew install node jq                                           # Node.js ve jq
```

## Kurulum

```sh
git clone https://github.com/Wayt-to/magi-board.git
cd magi-board
npm install
```

### Geliştirme modunda çalıştırma

```sh
npm run tauri dev
```

### Uygulama olarak derleme

```sh
npm run tauri build -- --bundles app
open "src-tauri/target/release/bundle/macos/MAGI Board.app"
```

Oluşan `MAGI Board.app` dosyasını `/Applications` klasörüne sürükleyebilirsin. İmzasız olduğu için ilk açılışta macOS uyarı verirse uygulamaya sağ tıklayıp **Aç**'ı seç.

### Kullanım limitleri için statusline kancası

Claude Code, 5 saatlik ve 7 günlük limit bilgisini yalnızca statusline komutuna verir. Panelin bu bilgiyi görebilmesi için statusline betiğinin gelen JSON'u bir dosyaya kaydetmesi gerekir.

**Zaten bir statusline betiğin varsa** (`~/.claude/settings.json` içinde `statusLine.command`), betikte girdiyi okuduğun satırdan (`input=$(cat)`) hemen sonra şunu ekle:

```sh
# MAGI Board: oturum başına son statusline girdisini sakla (limitler, bağlam, maliyet)
{ _sid=$(printf '%s' "$input" | jq -r '.session_id // empty' 2>/dev/null); [ -n "$_sid" ] && _md="$HOME/.claude/magi/status" && mkdir -p "$_md" && printf '%s' "$input" > "$_md/.$_sid.tmp" && mv -f "$_md/.$_sid.tmp" "$_md/$_sid.json"; } 2>/dev/null
```

**Statusline betiğin yoksa** `~/.claude/statusline.sh` dosyasını oluştur:

```sh
#!/bin/sh
input=$(cat)
{ _sid=$(printf '%s' "$input" | jq -r '.session_id // empty' 2>/dev/null); [ -n "$_sid" ] && _md="$HOME/.claude/magi/status" && mkdir -p "$_md" && printf '%s' "$input" > "$_md/.$_sid.tmp" && mv -f "$_md/.$_sid.tmp" "$_md/$_sid.json"; } 2>/dev/null
printf '%s' "$input" | jq -r '"◆ \(.model.display_name) │ \(.workspace.current_dir | split("/") | last)"'
```

ve `~/.claude/settings.json` dosyasına ekle:

```json
{
  "statusLine": { "type": "command", "command": "sh ~/.claude/statusline.sh" }
}
```

Limitler, herhangi bir Claude oturumunda bir sonraki mesajdan itibaren panelde görünür.

### İzinler

İlk kez iTerm'e geçtiğinde ya da bir onay panelini kullandığında macOS, **MAGI Board'un iTerm'i kontrol etmesine** izin isteyecek. İzin vermezsen sekmeye geçiş ve onay paneli çalışmaz. Sonradan *Sistem Ayarları → Gizlilik ve Güvenlik → Otomasyon* bölümünden açabilirsin.

## Nasıl çalışır

| Kaynak | Ne için |
|---|---|
| `~/.claude/projects/<proje>/<oturum>.jsonl` | Oturum transcript'leri: başlık, model, token, tur sayısı |
| `~/.claude/projects/<proje>/<oturum>/subagents/agent-*.jsonl` ve `.meta.json` | Alt ajanlar, türleri, modelleri, bitiş durumları |
| `~/.claude/sessions/<pid>.json` | Canlı Claude süreçleri ve anlık durumları (busy, idle, waiting …) |
| `~/.claude/magi/status/<oturum>.json` | Statusline kancasının yazdığı limit bilgisi |
| iTerm2 AppleScript | Sekmeye geçiş, oturumu açma, onay ekranını okuma ve cevap gönderme |

Transcript'ler artımlı ve paralel okunur: ilk tarama birkaç yüz MB'lık geçmişte ~100 ms, sonraki yenilemeler ~10 ms sürer. Oturumlar 2 sn, ajanlar 1,5 sn, kullanım 5 sn'de bir yenilenir.

## Proje yapısı

```
src/                      React arayüzü
  App.tsx                 ana yerleşim, yoklama, onay paneli tetikleme
  components/
    Header.tsx            başlık, MAGI oylaması, sayaçlar
    Roster.tsx            oturum listesi
    MagiGraph.tsx         ajan topolojisi (SVG)
    UsagePanel.tsx        limitler ve token kullanımı
    ApprovalPanel.tsx     onay / soru paneli
    LaunchDialog.tsx      model ve klasör seçerek / devir notundan başlatma
    CloseDialog.tsx       kapanış onayı
    ClosingTray.tsx       kapanış ilerlemesi ve yazılan devir notu
  screen.ts               iTerm ekranından soru ve seçenekleri ayrıştırma
  i18n.ts                 Türkçe / İngilizce metinler
  magi.ts                 isimlendirme, durumlar, biçimlendirme
src-tauri/src/
  claude.rs               ~/.claude verilerini okuyan katman
  term.rs                 iTerm2 / Terminal.app AppleScript köprüsü
  handoff.rs              devir notu yazdırıp oturumu kapatma
  i18n.rs                 backend mesajlarının dili
  lib.rs                  Tauri komutları
```

## Sınırlar

- Yalnızca macOS. Onay paneli ve sekmeye geçişin tam hali iTerm2 gerektirir.
- Onay paneli Claude Code'un terminal ekran düzenini okur; Claude Code arayüzü değişirse `src/screen.ts` güncellenmesi gerekebilir.
- Limit bilgisi en son mesaj atılan oturumun statusline verisinden gelir; hiç mesaj atılmadıysa boş görünür.

## Lisans

MIT
