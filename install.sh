#!/bin/sh
# sympathy の CLI を GitHub の Release から入れる（macOS の Apple シリコンと、Linux の x86_64・aarch64。入れ直し・更新にも使う）
#   curl -fsSL https://raw.githubusercontent.com/takemo101/sympathy/main/install.sh | sh
# VERSION=v0.1.0 で版を、INSTALL_DIR で置き場を指定できる。
# 既定の ~/.local/bin は、sympathy が起こすエージェントが書き換えられない。置き場を変えるときは、
# エージェントが書ける所（登録したプロジェクトの中など）を選ばない
set -eu

# 途中で切れたスクリプトを実行しないように、全部読んでから始める
main() {
	repo="takemo101/sympathy"
	install_dir="${INSTALL_DIR:-$HOME/.local/bin}"
	version="${VERSION:-latest}"

	os="$(uname -s)"
	case "${os}/$(uname -m)" in
	Darwin/arm64) target="aarch64-apple-darwin" ;;
	Linux/x86_64) target="x86_64-unknown-linux-gnu" ;;
	Linux/aarch64) target="aarch64-unknown-linux-gnu" ;;
	*)
		echo "error: 配布しているのは macOS の Apple シリコン版と、Linux の x86_64・aarch64（glibc）版だけです。" >&2
		echo "ほかは、リポジトリを取って just install でビルドしてください：https://github.com/${repo}" >&2
		exit 1
		;;
	esac

	asset="sympathy-${target}.tar.gz"
	if [ "$version" = "latest" ]; then
		base="https://github.com/$repo/releases/latest/download"
	else
		base="https://github.com/$repo/releases/download/$version"
	fi

	tmp="$(mktemp -d)"
	trap 'rm -rf "$tmp"' EXIT

	echo "取得します：$base/$asset"
	curl -fsSL "$base/$asset" -o "$tmp/$asset"
	curl -fsSL "$base/checksums.txt" -o "$tmp/checksums.txt"
	# 確かめられないものは入れない
	# shasum の無い Linux がある
	if command -v shasum >/dev/null 2>&1; then
		sha256="shasum -a 256"
	else
		sha256="sha256sum"
	fi
	# shellcheck disable=SC2086 # コマンドと引数に分ける
	if ! (cd "$tmp" && grep "  $asset\$" checksums.txt | $sha256 -c - >/dev/null); then
		echo "error: チェックサムが合いません。入れませんでした" >&2
		exit 1
	fi
	tar -xzf "$tmp/$asset" -C "$tmp" sympathy

	mkdir -p "$install_dir"
	# 動いているバイナリは上書きできない（macOS は起動を止め、Linux は断る）ので、別のファイルを作って差し替える
	cp "$tmp/sympathy" "$install_dir/.sympathy.new"
	chmod 755 "$install_dir/.sympathy.new"
	# 起動できないもの（対応しない版の macOS、古い glibc など）で、前の版を消さない
	if ! installed="$("$install_dir/.sympathy.new" --version)"; then
		rm -f "$install_dir/.sympathy.new"
		echo "error: 取得したバイナリが起動できません。入れませんでした" >&2
		exit 1
	fi
	mv -f "$install_dir/.sympathy.new" "$install_dir/sympathy"

	echo "入れました：$install_dir/sympathy（${installed}）"
	case ":$PATH:" in
	*":$install_dir:"*) ;;
	*) echo "warning: $install_dir が PATH にありません" >&2 ;;
	esac
	# `sympathy update` から呼ぶときは、起こし直しはそちらがする
	if [ -z "${SYMPATHY_UPDATING:-}" ]; then
		if [ "$os" = "Darwin" ] && [ -f "$HOME/Library/LaunchAgents/dev.sympathy.daemon.plist" ]; then
			echo "常駐を起こし直してください：launchctl kickstart -k gui/$(id -u)/dev.sympathy.daemon"
		elif [ "$os" = "Linux" ] && [ -f "$HOME/.config/systemd/user/sympathy.service" ]; then
			echo "常駐を起こし直してください：systemctl --user restart sympathy.service"
		fi
	fi
}

main
