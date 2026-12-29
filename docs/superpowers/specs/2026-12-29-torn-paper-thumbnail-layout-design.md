# Torn-paper thumbnail layout

Date: 2026-12-29. Status: approved by the owner on 2026-12-29.

![The three finals the owner approved as the house style](2026-12-29-torn-paper-thumbnail-layout-finals.jpg)

## Why

On 2026-12-29 the owner chose "the thought on paper" as the thumbnail style for
Human Psychology Explained. The three finals were made by hand. The app cannot
make them yet: it always sets the headline in capitals over a pale fade, and it
always asks the image model for a photograph, even on a painted channel.

## Goals

- The Publish screen makes thumbnails like the finals, with no hand work.
- The layout is a choice each channel makes in Settings.
- A painted channel gets painted thumbnail pictures.

## Not included

- No change to Boom & Busters. Its bible says photograph and its layout stays on
  the fade, so its thumbnail page and its prompts stay the same, character for
  character. A test holds this.
- No change to Shorts, chapter cards, films or uploaded thumbnails.
- No automatic face finding, and no new layouts beyond this one.

This has failed if the words are hard to read on a phone, the paper covers the
face, or painted lettering shows in the picture.

## Approaches

1. **A "Layout" choice in Settings, Thumbnails (recommended).** Two options:
   "Fade" (today's) and "Torn paper". One new setting and a second page layout.
2. **Follow the chapter card setting.** A channel with picture chapter cards
   would get paper thumbnails. No new control, but changing the film's cards
   would then change the thumbnails without saying so.
3. **Let the image model paint the paper and the words.** Least code, but it
   misspells words, the paper changes every time, and fixing a headline means
   paying for a new picture.

## The setting

- "Layout" sits in the "Thumbnail style" card, saved by the existing Save button.
- Channels that have never chosen get "Fade". No database migration is needed.
- Changing it does not touch thumbnails already made. "Compose again" on a
  thumbnail applies the new layout to its existing picture for free.

## The layout

- **Paper:** covers 47% of the width on the headline's side, edge to edge from
  top to bottom, with a torn inner edge, a thin lighter layer showing under the
  tear, and a soft shadow on the picture. On the right side it is mirrored. The
  tear has the same shape on every thumbnail.
- **Colours:** from the brand kit, so nothing is fixed to one channel. The paper
  runs from the surface colour to the background colour, and the ink is the
  primary text colour.
- **Words:** the brand's heading font at its heaviest weight, as typed, with no
  capitals added. Fraunces is loaded in its large display cut, as in the finals.
- **Size:** the words break into the one to four lines that let the type run
  biggest, up to 270 px and never under today's 120 px floor.
- **Marker:** a solid accent block behind the highlighted words, tall enough for
  letters such as g and y. The type on it is the light edge colour of the paper.
  That measures 4.55 to 1 on this channel's terracotta. Today's choice, the
  background colour, measures 3.55 and would warn on every thumbnail.
- **Picture:** the same colour lift as the finals (saturation 1.22, contrast 1.1).
- **Clear areas:** when the words are on the right they stay above YouTube's
  running time. The channel mark follows its own setting and sits on the paper.
- **Warnings:** contrast is measured against the paper instead of the fade. One
  new warning says when the words run past the paper's edge.

## The picture request

For every painted channel, with either layout:

- It opens "A 16:9 hand-drawn or painted illustration, not a photograph." and
  gives the bible's style line. "Change the picture" gets the same fix.
- The bible's style picture goes to the image model first, ahead of the thumbnail
  references. The current model, Nano Banana 3, takes one style image, and today
  that would be a finished thumbnail with paper and lettering on it. The
  references still guide the planner through their notes. A model with more
  style places gets the references as well.

For the torn-paper layout:

- It asks for the headline's half to be plain, not a third, and for the subject,
  or one large face, to be centred in the other half.
- It says no paper, torn edge, sign or lettering may be painted.

## The headline

For the torn-paper layout the planner is also told to:

- write the headline as a first-person thought of two to four words, in sentence
  case;
- name the word or two that carry the feeling, which become the marker. If those
  words are not in the headline they are ignored and there is no marker. The
  owner can change the marker on the Publish screen, as now.

## Known limit

A picture painted for the fade may have its face partly under the paper when it
is composed again. The remedy is to regenerate the picture, which is paid.

## Checks

- Tests for the page, the prompts, the planner's answer, the setting and the
  Settings screen, including the Boom & Busters test above.
- The three finals' headlines, one long headline and one on the right side are
  rendered through the app's own browser and looked at full size and at 168 px.
- One real picture after the deploy, about $0.14, only with the owner's yes.

## Putting it live

1. Deploy the web app. The film renderer is not touched.
2. Set Human Psychology Explained to "Torn paper", and "Mark on thumbnails" to
   "None", because the approved finals carry no channel name.

## Calls made while writing this

These were not discussed with the owner: the names "Fade" and "Torn paper", the
style picture going first, the marker word coming from the planner, the lighter
marker type, and the mark set to "None".
