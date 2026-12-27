# usage: check.sh <heading> <shell>   Runs the README blocks as pasted text.
root=$PWD
for doc in README.md README.pt-BR.md; do
  awk -v h="**$1" 'index($0,h)==1{f=1} f&&/^```/{if(b)exit;b=1;next} b' "$root/$doc" > "$RUNNER_TEMP/block.sh"
  for case in ok download hash extract; do
    cd "$(mktemp -d)"
    { case $case in
        download) echo 'curl() { command curl -fLO https://github.com/fabiohk/diffround/releases/download/v0.0.0/none.tar.gz; }' ;;
        hash) echo 'curl() { command curl "$@"; echo corrupt >> "$name.tar.gz"; }' ;;
        extract) echo 'tar() { return 1; }' ;;
      esac
      echo 'before=$PATH'; cat "$RUNNER_TEMP/block.sh"
      echo 'if [ "$PATH" = "$before" ]; then echo "PATH same"; else echo "PATH changed: $(command -v diffround)"; fi'
    } > run.sh
    out=$("$2" run.sh 2>&1); echo "== $doc $2 $case"; echo "$out" | grep -v "^ *[0-9]" | tail -5
    if [ $case = ok ]; then echo "$out" | grep -q "PATH changed: $PWD/diffround-v" || exit 1
    else echo "$out" | grep -q "PATH same" && ! echo "$out" | grep -q "^diffround 0" || exit 1; fi
  done
done
