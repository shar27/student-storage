# Student Storage Demo

Proof of concept: students book collection, storage and return of their boxes. No real payments or emails.

Runs on Cloudflare Workers (Express). **Bookings are saved in the visitor's browser only**, so the admin page lists just that browser's bookings and slot limits are not shared.

## Run locally

    npm install
    echo "ADMIN_PASSWORD=choose-something" > .dev.vars
    npm start

Open http://localhost:3000: the landing page with the floating booking form. `/book` is the form on its own page and `/admin` is the admin page. The form markup is in both `public/index.html` and `public/book.html`, so change both.

## Deploy

    npx wrangler login
    npm run deploy
    npx wrangler secret put ADMIN_PASSWORD

Prices, minimum charge and slot capacity are in `config.js`.
