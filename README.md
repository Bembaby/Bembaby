<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/Bembaby/Bembaby/main/images/black-hole-dark.svg" />
  <img src="https://raw.githubusercontent.com/Bembaby/Bembaby/main/images/black-hole-light.svg" alt="A spinning black hole drawn in text" width="100%" />
</picture>

Hey, thanks for stopping by.

If you stumbled onto my profile, I hope you're a passionate programmer like me. I try to put some creativity into everything I make, and I hope you find something here you like.

I made [FitTrack+](https://apps.apple.com/us/app/fittrack/id6756076614), a fitness app for iPhone and Apple Watch, and websites for [a diner](https://www.parkwestdiner.com/) and [a radio host](https://www.danaschaeffer.com/).

Lately I've been fixing bugs in other people's projects. Here's what was broken in a few of them:

- [Chart.js](https://github.com/chartjs/Chart.js/pull/12665): a chart could go flat and lose its only spike, because 98 came out as 97.99999999999999 and got rounded down.
- [React Hook Form](https://github.com/react-hook-form/react-hook-form/pull/14168): slow-loading defaults could overwrite a form you'd already reset and filled in, so it submitted the wrong name.
- [Svelte](https://github.com/sveltejs/svelte/pull/19861): a new subscriber to a store could stop hearing updates if it joined while the last one was leaving.
- [Tortoise ORM](https://github.com/tortoise/tortoise-orm/pull/2456): looking at a query's SQL before running it could make an update or delete hit the wrong rows.
- [Air](https://github.com/air-verse/air/pull/983): the live reload proxy cut off event streams after five seconds.
- Autoprefixer: two CSS grid bugs, reported in [2018](https://github.com/postcss/autoprefixer/pull/1602) and [2020](https://github.com/postcss/autoprefixer/pull/1606).

There's a run of them in Hugging Face's [sentence-transformers](https://github.com/huggingface/sentence-transformers/pulls?q=is%3Apr+is%3Amerged+author%3ABembaby) too, and [the full list is here](https://github.com/search?q=author%3ABembaby+is%3Apr+is%3Amerged+is%3Apublic+-user%3ABembaby&type=pullrequests&s=created&o=desc).

The black hole is worked out one ray of light at a time, then typed. [Here's the code](scripts/black-hole.mjs).

Say hi anytime at belal919@live.com, or wander over to [belalembaby.com](https://www.belalembaby.com). Arabic, English and Spanish all work.

Belal
