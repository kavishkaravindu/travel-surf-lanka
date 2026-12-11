# Travel Surf Lanka: travel booking backend

The server behind the travel booking engine. It stores everything in **MongoDB** and provides the API for the two front ends, which it also serves:

```
Travel Surf Lanka/
  backend/                          this folder: API server (Node.js + MongoDB)
  admin/                            admin dashboard (static pages, served at /admin/)
  frontend/                         main website
  frontend/travel-booking/public/   customer booking site (static pages, served at /)
```

The only things taken from the main website are read-only: the destination catalogue (`frontend/data`) and its photographs (`frontend/img`).

Three ways to book:

- **Travel packages**: ready-made itineraries, managed in the admin panel.
- **Build your own tour**: a seven-step planner with document upload and itinerary analysis.
- **Hire a vehicle**: daily vehicle hire with a live price calculator.

Every booking is a request. An administrator reviews it, sends a quotation, and the customer approves it under "My booking". No online payment is taken; payments are recorded by staff.

## Run it

Needs Node.js 22.13 or newer and a MongoDB database (MongoDB Atlas, or any replica set; transactions are used).

```
cd backend
npm install
npm start
```

- Booking site: http://localhost:4100/
- Admin dashboard: http://localhost:4100/admin/
- Health check: http://localhost:4100/api/health

The connection string is read from `backend/.env` (copy `.env.example`). **Never commit `.env`**; it is in `.gitignore`.

On the first start the server creates the collections and indexes, loads the starting data and prints the admin sign-in to the console. Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` before the first start to choose them yourself; otherwise a password is generated and shown once.

If the server cannot connect, check in Atlas that the database user and password are right and that this computer's IP address is allowed under Network Access.

`npm test` runs the backend tests (pricing, availability, uploads, quotations, permissions). They use a temporary database on the same cluster, named `tsl_test_...`, and delete it afterwards; the real database is not touched.

## Settings (environment variables or `.env`)

| Variable | Default | Purpose |
| --- | --- | --- |
| `MONGODB_URI` | none, required | MongoDB connection string |
| `MONGODB_DB` | `travel_booking` | Database name |
| `PORT` | `4100` | Port the server listens on |
| `BASE_PATH` | none | Set to `/travel-booking` (for example) when a reverse proxy serves the engine under a path on the main domain |
| `STORAGE_DIR` | `./storage` | Where uploaded documents and images live (files stay on disk; the database holds their records) |
| `FRONTEND_DIR` | `../frontend/travel-booking/public` | Customer booking site |
| `ADMIN_DIR` | `../admin` | Admin dashboard |
| `CATALOGUE_DIR` | `../frontend` | Folder holding the main site's `data/` and `img/` |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | generated | First administrator, used only when no user exists yet |
| `SECURE_COOKIES` | off | Set to `1` in production (HTTPS) |
| `TRUST_PROXY` | off | Set to `1` behind a reverse proxy so rate limits see the visitor's address |

Everything else (company details, currency, lead times, upload limits, vehicle inclusions, terms) is edited in the admin dashboard under Settings.

## The database

Database `travel_booking`, one collection per kind of record:

| Collection | Holds |
| --- | --- |
| `packages` | Packages, each with its itinerary days, options and departure dates inside the document |
| `destinations`, `activities`, `services` | The catalogue customers choose from |
| `vehicles`, `vehicle_rates` | Vehicle categories and their daily rates (dated rates allowed) |
| `customers` | One record per email address |
| `bookings` | Every request of all three types, with its details and chosen destinations/activities |
| `quotations` | Quotation versions with their line items (selling price and supplier cost per line) |
| `payments`, `status_history`, `notes`, `documents` | Records attached to a booking |
| `users`, `sessions` | Admin accounts and sign-ins (sessions expire by themselves) |
| `settings` | Business settings changed in the admin panel |
| `counters` | The last number used for each collection's `id` |

Every record has a short numeric `id` (1, 2, 3...) used by the API and in admin page addresses, alongside MongoDB's own `_id`.

Things the database enforces: unique booking references, one booking per submitted form (a double click cannot create two), unique emails, slugs and codes, and seats on a fixed departure cannot be oversold even when two people confirm at the same moment.

Vehicles, rates, services and activities are also kept in the server's memory for up to 20 seconds so live prices are instant. Edits made in the admin panel apply immediately; an edit made directly in Atlas can take up to 20 seconds to show.

## The button on the main website

`frontend/index.html` has one link, `id="travelBookingLink"`, pointing at `/travel-booking/` and opening in a new tab. Change that one `href` if the engine is hosted elsewhere.

For local work, `frontend/serve.json` redirects `/travel-booking/` to `http://localhost:4100/`, so the button works when both servers are running (`npm start` in `frontend`, `npm start` in `backend`).

## Going live

- Run the backend as a Node process and put it behind your web server (for example proxy `/travel-booking/` to it with `BASE_PATH=/travel-booking`), or give it its own subdomain.
- Set `MONGODB_URI` in the host's environment settings rather than uploading `.env`. In Atlas, allow the server's IP address and use a strong database password.
- **Do not let a static file host serve the `backend` folder.** `.env` holds the database password and `storage/` holds customers' documents.
- Back up `STORAGE_DIR`; turn on backups for the Atlas cluster.
- Run one copy of the server. (Rate limits and the short price cache are per process.)
- Before opening to customers, review in the admin panel: package prices and inclusions, supplier costs, accommodation and activity prices, contact details and payment instructions. See "Starting data" below.

## Starting data

- **Vehicles and daily rates** are the four categories and prices supplied for the project, with the supplied inclusions and exclusions.
- **Destinations** are imported from the main site's catalogue (154 places). "Sync from website catalogue" in the admin panel adds new ones later without overwriting edits.
- **Five packages** are assembled from catalogue destinations so the system is usable on day one. Their prices, accommodation supplements and inclusion lists are placeholders, and supplier costs are zero. Replace them with real figures.
- **Activities, accommodation levels and extras** start at price 0, which customers see as "quoted separately".

## Roles

| Role | Can do |
| --- | --- |
| Owner | Everything, including team accounts |
| Manager | Everything except team accounts |
| Agent | Bookings, quotations, customers and documents; reads the catalogue and finance |
| Viewer | Read only |

## How prices work

All prices are calculated on the server in `src/pricing.mjs`; the browser only displays them.

- Vehicle hire: daily rate × billable days. Every calendar day from pick-up to drop-off counts, so the same day is one day. Dated rates (for example a peak season rate) are applied day by day.
- Each quotation line stores a selling price and a supplier cost. Totals keep subtotal, additional charges, discount, final total, supplier cost and gross profit apart. Customer pages and the printable quotation never include cost or profit.
- The first quotation version is the estimate the customer saw. Staff edit it or create new versions; sent versions cannot be changed.

## Not included

- **Email**: the system does not send emails. Customers open their quotation with their booking reference and email address; staff can print or save the quotation as a PDF.
- **Payment gateway**: none is configured, so no card payments are taken. Staff record payments by hand.
- **Itinerary analysis** matches the text of an uploaded PDF, DOCX or TXT against the destination list, activity keywords and dates. It does not read scanned images, and it only suggests; the customer chooses what to add.

## Layout

```
server.mjs            web server, static files, error handling
src/db.mjs            MongoDB connection, collections and indexes, ids, transactions, settings
src/pricing.mjs       pricing engine
src/bookings.mjs      booking rules, availability, quotations
src/public-api.mjs    customer API        src/admin-api.mjs   admin API
src/uploads.mjs       upload validation   src/analyze.mjs     itinerary analysis
src/seed.mjs          starting data       src/print.mjs       printable documents
src/auth.mjs          sign-in, sessions and roles
test/                 backend tests
```
