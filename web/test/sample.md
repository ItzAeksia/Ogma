---
title: Welcome to Ogma
tags:
  - markdown
  - guide
---

# Welcome to Ogma

Ogma opens **Markdown** files and shows them properly. No ads, no account, and nothing leaves your phone. Read the [setup guide](docs/Setup%20guide.md), or jump to [the maths](#maths).

## Things to try

- [x] Open a file
- [ ] Press and hold some text to highlight it
- [ ] Pinch to change the text size
  - [ ] Nested boxes work too

> [!TIP] Watch the stem
> Every stroke on the right-hand edge is a heading.

> [!WARNING]
> Web pictures stay off until you allow them.

### Code

```python
def greet(name: str) -> str:
    """Say hello."""
    return f"Hello, {name}!"  # friendly

print(greet("Ogma"), 42)
```

| App | Ads | Price | Notes |
| --- | :-: | --: | --- |
| Ogma | No | £0.00 | Open source |
| The others | Yes | £4.99 | Pop-ups every few files, and a banner |

## Maths

Inline maths like $e^{i\pi} + 1 = 0$ sits in the line, and big sums get their own space:

$$
\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}
$$

## Diagrams

```mermaid
flowchart LR
  A[Open file] --> B{Looks right?}
  B -->|Yes| C[Read]
  B -->|No| D[Tidy it]
  D --> C
```

## Pictures

![A local picture](images/pic.png)

![A web picture](https://example.com/pic.png)

A footnote is handy[^1]. So is ==marking text== and ~~crossing it out~~ :tada:

[^1]: It opens at the bottom of the page.

##Broken heading

| No | Header line |
| 1 | 2 |

<script>window.__hacked = 1</script>
<img src="x" onerror="window.__hacked = 2">
<a href="javascript:window.__hacked=3">bad link</a>

#### Last bit

The quick brown fox jumps over the lazy dog. The quick brown fox naps.
