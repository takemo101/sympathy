# `sympathy` コマンドの出し入れ。
# 置き場の `~/.local/bin` は、常駐が起こすエージェントが書き換えられない（daemon/src/acp/sandbox.ts）。
# `just bin_dir=/path install` で変えるときは、エージェントの書ける所（登録したプロジェクトの中など）を選ばない

bin_dir := env("HOME") / ".local/bin"
target := bin_dir / "sympathy"

# 使えるレシピを出す
default:
    @just --list

# 動いているバイナリを上書きすると macOS が起動を止めるので、別のファイルを作って差し替える。
# ビルドして入れる（入れ直しにも使う）
install:
    pnpm install --frozen-lockfile
    pnpm run build
    mkdir -p "{{ bin_dir }}"
    cp dist/sympathy "{{ target }}.new"
    mv -f "{{ target }}.new" "{{ target }}"
    @echo "入れました：{{ target }}（常駐を動かしているなら、起こし直してください）"
    @command -v sympathy >/dev/null || echo "{{ bin_dir }} が PATH にありません"

# 外す（設定と記録の ~/.sympathy は残る）
uninstall:
    rm -f "{{ target }}"
    @echo "外しました：{{ target }}"
    @test ! -f "$HOME/Library/LaunchAgents/dev.sympathy.daemon.plist" || echo "launchd の登録が残っています：launchctl bootout gui/$(id -u)/dev.sympathy.daemon のあと、plist を消してください"
    @test ! -f "$HOME/.config/systemd/user/sympathy.service" || echo "systemd の登録が残っています：systemctl --user disable --now sympathy のあと、~/.config/systemd/user/sympathy.service を消してください"

# ハブを Cloudflare に配備する（初回も更新も。中身は `sympathy deploy`）
deploy *args:
    node daemon/src/main.ts deploy --dir "{{ justfile_directory() }}" {{ args }}
