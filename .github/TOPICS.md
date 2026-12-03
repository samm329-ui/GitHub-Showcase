# Repository discoverability

GitHub **topics** are the tags that make this repository show up in GitHub
search and on topic pages. They are repository *settings*, so they cannot be
committed as a file — this note is the maintained source of truth for the
maintainer, plus a copy-paste command to apply them.

> [!NOTE]
> GitHub allows a maximum of **20 topics** per repository. The list below uses
> all 20; replace one rather than adding a 21st.

## Recommended topics

| # | Topic | Why |
| --- | --- | --- |
| 1 | `typescript` | Implementation language |
| 2 | `nodejs` | Runtime |
| 3 | `github` | The subject and the API used |
| 4 | `automation` | Core value proposition |
| 5 | `video-generation` | Primary output |
| 6 | `video-automation` | Unattended, repeatable pipeline |
| 7 | `text-to-speech` | Chatterbox-Turbo narration stage |
| 8 | `tts` | Common search alias |
| 9 | `chatterbox` | Specific local TTS engine |
| 10 | `ffmpeg` | Rendering/compositing stack |
| 11 | `chromium` | Capture via CDP |
| 12 | `groq` | Narration writer provider |
| 13 | `llm` | AI-scripted narration |
| 14 | `content-creation` | Audience/use case |
| 15 | `social-media` | Publishing target |
| 16 | `instagram-reels` | 9:16 safe-zone layout |
| 17 | `short-form-video` | Format |
| 18 | `cli` | How it is driven |
| 19 | `sqlite` | History and de-duplication |
| 20 | `open-source` | Licence/community signal |

## Apply with GitHub CLI

Requires `gh auth login` first. Run from anywhere:

```bash
gh repo edit samm329-ui/GitHub-Showcase \
  --add-topic typescript --add-topic nodejs --add-topic github \
  --add-topic automation --add-topic video-generation --add-topic video-automation \
  --add-topic text-to-speech --add-topic tts --add-topic chatterbox \
  --add-topic ffmpeg --add-topic chromium --add-topic groq \
  --add-topic llm --add-topic content-creation --add-topic social-media \
  --add-topic instagram-reels --add-topic short-form-video \
  --add-topic cli --add-topic sqlite --add-topic open-source
```

Verify with `gh repo view samm329-ui/GitHub-Showcase --json repositoryTopics`.

## Suggested repository "About" description

The current description undersells the project. Suggested replacement (fits
GitHub's 350-character limit):

> Turn any GitHub repository into a narrated, captioned 9:16 showcase video — local Chatterbox-Turbo TTS, free Groq narration, no paid subscriptions. Also runs Lazy News and 16:9 Octavia episodes.

Set it with:

```bash
gh repo edit samm329-ui/GitHub-Showcase \
  --description "Turn any GitHub repository into a narrated, captioned 9:16 showcase video — local Chatterbox-Turbo TTS, free Groq narration, no paid subscriptions. Also runs Lazy News and 16:9 Octavia episodes."
```

A repository website can also be linked from Settings → General. Point it at
the README's best entry point rather than an external site until one exists.
