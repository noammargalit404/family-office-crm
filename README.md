# Family Office CRM

Internal family office CRM and client reporting, in Hebrew and English.

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/c1f3a33f-3a85-43dd-a0af-070b37b920e9).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```

## The real app and the test copy

| | Repository | Lovable project | Data |
|---|---|---|---|
| Real app | `family-office-crm` | Family Office CRM | Real clients, once approved |
| Test copy | `family-office-crm-test` | Family Office CRM TEST | Sample data only |

1. A change goes to the test copy first and is checked there with sample data.
2. After approval the same change is merged here, and published in Lovable.
3. A database change is asked for in each project's Lovable chat, in the test copy first. In the real app it takes effect at once, before publishing.

These files belong to each project and are never copied between the two: `.env`, `drizzle/`, `supabase/`, `src/integrations/supabase/`.
Don't connect the statements mailbox to the test copy.

`src/lib/guardrails.test.ts` checks the security rules (outside addresses, outside AI, keys, sign-in). Run all tests before every merge.
