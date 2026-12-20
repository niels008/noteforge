# Transcription check

Runs a whole made-up call through the app's real recording code and speech engine, and scores the words.
Nothing here is real: the voices are macOS text to speech and the customer is fictional.

```sh
mkdir /tmp/call && cd /tmp/call
python3 /path/to/make_call.py                      # clean, hard (phone line + noise), headphones, loud echo, talk-over
cargo build --release -p noteforge-asr             # from the repository root
for sc in clean hard headphones loudecho talkover; do
  NOTEFORGE_HELPER_DIR=$PWD/target/release NF_ASR=/path/to/whisper-model.bin \
  NF_ME=/tmp/call/$sc-me.f32 NF_THEM=/tmp/call/$sc-them.f32 \
  cargo test -p noteforge-meet --test real_call -- --ignored --nocapture | grep -E '^LINE|^LANG' > /tmp/call/out-$sc.txt
  python3 /path/to/score.py /tmp/call/out-$sc.txt
done
```

`score.py` prints the word error rate per speaker (lower is better) against `ref.json`. Last result with Whisper large v3 turbo:
2 to 8 % on every scenario. The talk-over score is inflated because the interrupting sentence is scored out of order; read its lines.
