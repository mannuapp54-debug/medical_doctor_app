# MySQL API

The mobile app talks to this API; MySQL credentials stay on the backend and must
never be placed in the Expo app.

## Local setup

1. Copy `backend/.env.example` to `backend/.env` and set your MySQL password
   locally. Do not commit `backend/.env` or paste its contents into chat.
2. From the project root, run `npm install --prefix backend`.
3. From the project root, create the database and tables with `npm run db:setup`.
4. Add `ADMIN_EMAIL` and a new, strong `ADMIN_PASSWORD` to `backend/.env` (quote
   the password if it contains `#` or spaces), then create or reset the admin
   account with `npm run admin:create`. Only a bcrypt hash is stored in MySQL.
5. Start the API with `npm --prefix backend run start`.
6. Copy the root `.env.example` to `.env`. For a phone on the same Wi-Fi, set
   `EXPO_PUBLIC_API_URL` to `http://<your-computer-LAN-IP>:3000/api`; use
   `http://127.0.0.1:3000/api` only when the app and API run on the same computer.
7. Start Expo and import the clinic's doctor JSON:
   `npm --prefix backend run import-doctors -- "C:\path\to\doctors.json"`.

The admin signs in at `/admin/login`; the profile screen links to the admin
login. Admin sessions expire after one hour and after 30 minutes of inactivity.
On web, each browser tab stores its admin login separately, so a new tab requires its own login. The admin panel can
add, edit, view, and archive doctors. The admin list loads 20 records per page and can be
filtered by doctor name and specialty. Archived doctors are hidden from booking but retain
their appointment history and can be restored from the admin panel. Admins can
also add, rename, and archive specialties, upload specialty images, and restore
archived specialties. Renaming a specialty updates matching doctor records;
archiving a specialty keeps its doctors and appointment history.
Admins can create and disable receptionist, nurse, lab, pharmacy, and accounting
logins from **Admin → Clinic staff**. The generated temporary password is shown
once; staff must change it at first sign-in. Staff sign in at `/admin/login`
with their username or email and are routed to their role-based portal. Doctors
continue to use **Admin → Doctor access** for doctor-specific logins.
The first sign-in password change is available in the clinic portal and is
required before staff can use protected clinic actions.
The **Home banners** section manages the Home-screen carousel: admins can add
and edit banners, archive and restore them, or permanently delete them after
confirmation. The heading, message, and button label are optional; a banner
image is required and can be uploaded or provided as a URL. Uploads are cropped
to 16:9 and resized before being stored with the backend uploads. After updating
the backend, run `npm run db:setup` from the project root and restart the API so
the `home_banners` table and routes are available to the app.
The Admin **Appointments** section shows date-wise booking totals, each doctor's
confirmed, cancelled, and visited appointment counts. Admins can mark a confirmed
booking as visited; patients can no longer cancel it after that. The report shows
paginated booking details
including the patient's name, phone, reason, appointment date/time, status, and
booking creation time. The report refreshes automatically every 30 seconds and
has a manual refresh button. Patient email is not collected by the booking form.
It also shows the latest user bookings across all dates and statuses, ordered
newest-first, with 20 bookings per page. After updating the backend, run
`npm run db:setup` from the project root to add the booking-time and appointment
indexes and visited status to existing databases.

The database setup seeds the 16 specialty categories already used by the
clinic's doctor records. Run `npm run db:setup` from the project root after
updating the backend to create the specialty table and add any missing defaults.
This setup is safe to rerun and does not overwrite existing specialty edits.

## Admin password recovery

The login screen's **Forgot password?** flow sends a six-digit, one-time code to
the admin email on file. The code expires after 10 minutes, allows up to five
verification attempts, and is invalidated after use. Password reset revokes
existing admin sessions.

Configure an SMTP sender in `backend/.env` before using password recovery:

```env
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-sender@gmail.com
SMTP_PASSWORD=your-provider-app-password
SMTP_FROM=your-sender@gmail.com
```

For Gmail, use a Google App Password (not the normal account password). Keep
SMTP credentials in `backend/.env`; never put them in the Expo app or share
them in chat. After changing the database schema, run `npm run db:setup` from
the project root. This creates the reset-code table if it does not exist and
does not delete existing records.

## Mandatory admin two-factor authentication

Legacy admin accounts and role-based Admin/Super Admin accounts require a
one-time email code after password verification. The code is sent through the
configured SMTP sender to the active Admin account's registered email address;
first sign-in enables email verification only after the code is verified. The
server stores only a keyed hash of each code and does not create an authenticated
Admin session until verification succeeds. Recovery codes are displayed once
and only keyed hashes are stored. Email verification depends on the security of
the registered Admin mailbox; protect it with its own strong password and MFA.

Set `ADMIN_SECURITY_KEY` in `backend/.env` before admin enrollment. Create
it in a trusted local shell with:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Keep the key in a secret manager for production, back it up separately from the
database, and retain the same key during restores. It protects one-time code and
recovery-code hashes. Losing the key invalidates pending email codes and makes
recovery codes unusable. Run `npm run db:migrate` after updating the backend.
Migration 010 revokes existing admin sessions so admins must sign in and enroll
again.
Admin sessions expire after 30 minutes without activity and are listed in
**Admin → Security**, where admins can revoke individual or all of their
sessions. The dashboard shows recent audit events and repeated failed-login
activity. Migration 011 adds MySQL-backed, hashed login rate-limit windows shared
between backend instances. Admin, staff/patient, and doctor logins apply bounded
account and IP limits, with progressive delays after repeated attempts. Apply all
migrations before starting every backend instance.
Migration 013 adds hashed, expiring Admin email codes for login and sensitive
actions. Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, and
`SMTP_FROM`; `SMTP_FROM` should be the authenticated sender address. Login codes
are sent only to each active Admin account's registered email. Sensitive-action
codes require the current password as well and are limited to one send per
account per minute.
Migration 014 removes the obsolete authenticator-app TOTP secret columns. It
does not delete Admin accounts, email codes, or recovery codes. The
`ADMIN_TOTP_ENCRYPTION_KEY` setting remains supported as a compatibility
fallback for existing installations; new installations should use
`ADMIN_SECURITY_KEY`.

## Admin web sign-in CAPTCHA

The shared web Clinic sign-in page renders Google's reCAPTCHA v2 Checkbox. It
loads `https://www.google.com/recaptcha/api.js` and sends the checkbox response
token to the backend before credential checks for both legacy Admin and
role-based portal sign-ins. The backend posts the token and its secret to
Google's siteverify endpoint, then requires a successful response and an
allowlisted hostname. It fails closed if configuration is missing or Google's
verification service is unavailable. Native app sign-in is intentionally
unavailable; use the web sign-in page.

Create a **reCAPTCHA v2 Checkbox** site and register the local and production
web hostnames. Add its public site key to the app's root `.env` as
`EXPO_PUBLIC_RECAPTCHA_SITE_KEY`, then rebuild/restart the web app. Put the
matching `RECAPTCHA_SECRET_KEY` only in `backend/.env`, and set
`RECAPTCHA_ALLOWED_HOSTNAMES` to exact comma-separated hostnames (for example
`localhost,127.0.0.1` for local development). Never put the secret in the app,
commit it, or send it in chat. CAPTCHA tokens are single-use; Admin login
requests a fresh checkbox response when it must fall back to the legacy login
endpoint. Do not include patient data in CAPTCHA requests.

Password changes enforce the configured complexity policy, check the current and
last five stored password hashes, and query the Have I Been Pwned Pwned Passwords
range API using only the first five characters of a SHA-1 digest. The password
itself and the remaining hash suffix stay on the backend. The default
`COMPROMISED_PASSWORD_FAILURE_MODE=reject` refuses changes when the lookup service
is unavailable; explicitly setting it to `allow` permits changes during outages
and logs a warning. A compromised password is always rejected.

Security notifications use the existing SMTP settings. They cover new or
unfamiliar Admin sign-in contexts, repeated failed logins, Admin 2FA changes,
password changes, Admin session revocation, and staff account disabling. Configure
`SECURITY_ALERT_EMAIL` for a dedicated security mailbox; otherwise active Admin
email addresses are used. Messages contain no passwords, OTPs, recovery codes, or
tokens. Delivery failures are logged and do not break authentication or account
updates.

Migration 012 adds password-hash history and the private audit archive table.
The server archives eligible non-security audit events older than
`AUDIT_LOG_RETENTION_DAYS` (default 365, allowed range 30–3650) in a transaction
before deleting them from the live table. Admin authentication, password, 2FA,
session, staff status, and medical-report access events are retained in the live
table; archived rows are retained indefinitely. The app exposes no audit update
or delete API. Production database grants should deny ordinary account holders
direct modification of both audit tables.

Admin email changes, 2FA changes, Super Admin creation, and revoke-all sessions
require the current password and a fresh email or unused recovery code.
Schedule and permission-mutation endpoints are not currently exposed by this API;
Super Admin grants are protected at account creation.

## Patient SMS OTP

Patient OTP delivery is configured only in `backend/.env`. Local development
can use `SMS_MODE=test` with a private six-digit `SMS_TEST_OTP`; the code is
never returned by the API or written to logs. Test mode refuses to run when
`NODE_ENV=production`.

For production, set `SMS_MODE=twilio` and provide `SMS_TWILIO_ACCOUNT_SID`,
`SMS_TWILIO_AUTH_TOKEN`, and either `SMS_TWILIO_FROM` or
`SMS_TWILIO_MESSAGING_SERVICE_SID`. Credentials must remain backend-only.
Twilio requests are sent over HTTPS; an API request is considered accepted only
when the provider returns a message SID. Configure the provider's country,
sender, and regulatory settings before live use.

OTP codes expire after ten minutes, are stored as SHA-256 hashes, allow at most
five verification attempts, and can be consumed only once. Requests are limited
to one per minute and three per phone/purpose within fifteen minutes, as well as
an IP-based rate limit. A new accepted request invalidates an older active code.
The patient registration screen never displays or logs the code.

The doctor import expects an array with `id`, `name`, `specialty`,
`qualification`, `experience`, `rating`, `reviews`, `fee`, and `location`.
Optional fields are `nextAvailable`, `avatar`, and `imageUrl`. The new database
starts empty; import only verified clinic data.

## Clinic role system

The versioned API is available below `/api/v1`. It provides role-based login,
user and role administration, patients, appointments, check-in/queue operations,
and audit logs. The legacy `/api` routes remain active for existing patient and
admin screens.

Migration and seed commands:

```powershell
npm run db:migrate
npm run db:seed
npm run db:status
npm run db:setup
npm run admin:create
npm --prefix backend run start
```

`db:setup` is repeatable and applies only missing versioned migrations, then
seeds default roles and starter settings. Migration files are checksum-protected;
do not edit a migration after it has been applied. Create a new numbered
migration for schema changes. The setup never drops or truncates tables.

Role login:

```text
POST /api/v1/auth/login
GET  /api/v1/auth/me
POST /api/v1/auth/logout
POST /api/v1/auth/password
```

Other initial v1 resources:

```text
GET/PATCH /api/v1/users
GET/POST  /api/v1/staff-users
PATCH     /api/v1/staff-users/:id/status
GET       /api/v1/roles
GET       /api/v1/permissions
GET       /api/v1/audit
GET/POST  /api/v1/patients
POST      /api/v1/auth/patient/otp/request
POST      /api/v1/auth/patient/otp/verify
GET/PUT   /api/v1/patients/me/profile
GET/POST  /api/v1/patients/:id/family-members
PUT       /api/v1/family-members/:id
PATCH     /api/v1/family-members/:id/status
GET/POST  /api/v1/patients/:id/allergies
PUT       /api/v1/allergies/:id
PATCH     /api/v1/allergies/:id/status
GET/POST  /api/v1/patients/:id/medications
PUT       /api/v1/medications/:id
PATCH     /api/v1/medications/:id/status
GET       /api/v1/patients/:id/medication-history
GET       /api/v1/appointments
PATCH     /api/v1/appointments/:id/status
POST      /api/v1/appointments/:id/check-in
GET       /api/v1/appointment-doctors
POST      /api/v1/appointments
GET       /api/v1/queue/summary
GET       /api/v1/queue/display
GET       /api/v1/queue
PATCH     /api/v1/queue/:id/status
GET       /api/v1/billing/patients
GET       /api/v1/billing/patients/:id/appointments
GET       /api/v1/invoices
GET       /api/v1/invoices/:id
POST      /api/v1/invoices
POST      /api/v1/invoices/:id/issue
POST      /api/v1/invoices/:id/cancel
POST      /api/v1/invoices/:id/payments
POST      /api/v1/payments/:id/refunds
PATCH     /api/v1/refunds/:id/status
GET/POST  /api/v1/expenses
```

Patient profile, family, allergy, medication, and history endpoints require a
valid API session and enforce patient ownership or the corresponding staff
permissions. Family members and clinical history are deactivated or versioned
rather than physically removed.

Default role names are `super_admin`, `admin`, `doctor`, `receptionist`, `nurse`,
`lab_staff`, `pharmacist`, `accountant`, and `patient`. Existing legacy admins are
mapped to this role system during seed: the first active legacy admin becomes
`super_admin`, and additional legacy admins become `admin`.

Admins can select and crop doctor photos in the app. Uploaded images are resized
to JPEG, limited to 4 MB, and stored in `backend/uploads/`; back up that folder
alongside the database. The folder is excluded from Git.

The API preserves guest booking. It issues a random guest token, stores only its
hash in MySQL, and scopes appointment reads/cancellations to that guest session.
Booking slots are shown and validated using India Standard Time; a booking must
be at least three hours ahead. Past slots and slots inside that window are
disabled in the app, and the API independently rejects them.

Reception appointment creation and doctor search require `appointments.create`;
patient search/list and detailed queue viewing require `patients.view`; the
queue dashboard/display require `queue.view`; check-in and queue transitions
require `appointments.check_in`. Queue display returns only the token, doctor,
time, and status. Marking a walk-in bypasses only the three-hour lead time, is
restricted to the receptionist role, and requires an audit reason; schedule,
approved-leave, past-time, duplicate-patient, and capacity checks still apply.
Queue tokens are allocated transactionally per clinic date. Migrations
`005-reception-queue.sql` and `006-walk-in-audit-reason.sql` add the staff
booking and queue metadata without dropping existing records.

Billing uses the existing invoice, payment, refund and expense tables; no new
billing migration was necessary. Invoice creation stores calculated line
totals in a draft; issuing freezes its items, and unpaid drafts or issued
invoices can be cancelled without deleting history.
When creating an invoice for a clinic patient, billing staff can link it to an
unbilled appointment for that patient. A cash collection is recorded against
the issued invoice with a receipt/reference number, and appears in payment
history; the app does not directly overwrite appointment or invoice status.
The appointment-link lookup index is added by migration
`008-appointment-linked-invoice-index.sql`.
Discount and tax are explicit INR amounts, not tax-rate calculations. Payments
are recorded manually for cash, card, UPI, bank transfer, cheque or other
methods; no payment gateway is configured. Refunds are created as pending and
must be explicitly marked complete or failed by authorized staff. Invoice and
payment changes are audited; patient accounts can view only their own invoices,
while staff access is permission-gated.
Payment capture requires a provider-specific receipt/reference so duplicate
references are rejected by the database.
Invoice viewing requires `billing.view`; creation, issue and cancellation
require `billing.create`; payment capture requires `payments.record`; refund
creation and completion require `refunds.create`; expense access requires
`expenses.manage`. Invoice items cannot be edited after issue, and cancellation
is blocked after a payment has been recorded.
Use HTTPS before making the API available outside a trusted local network.

## Doctor portal

The doctor portal is available from the patient profile's **Doctor portal login**
link. Apply the additive doctor portal schema before starting the updated API:

```powershell
npm run db:migrate
npm run db:status
```

Only a Super Admin or an Admin with the user-management permissions can create
and activate a doctor login from **Admin → Doctor access**. The administrator
sets the doctor's username and initial password; an email address is optional.
The password must meet the clinic password policy and is shown once after
creation so it can be shared securely. New accounts start inactive and require a password change at first
login, so activate the account before the doctor signs in. Doctor login requires
an active user, doctor login mapping, doctor role, and active catalogue doctor
profile. Sessions expire after eight hours; logout, account deactivation,
password reset, and password change revoke sessions as applicable.
The **Admin → Doctor logins** page lists created accounts grouped by specialty.
Its shortcut opens the normal doctor sign-in form with the username filled in;
the doctor's password is still required.

Doctor portal API resources are under `/api/v1/doctor`:

```text
POST  /auth/login
GET   /auth/me
POST  /auth/logout
PATCH /auth/password
POST  /accounts                         (Admin only)
GET   /accounts                         (Admin only)
PATCH /accounts/:doctorId/status        (Admin only)
POST  /accounts/:doctorId/reset-password (requires users.reset_password)
GET   /dashboard
GET   /appointments
GET   /appointments/:id
PATCH /appointments/:id/status
GET   /patients/:patientId/records
GET   /patients/:patientId/records/:recordId/file
GET/PUT /schedules
GET/POST /leaves
GET/PATCH /leave-requests                 (Admin only)
POST  /appointments/:appointmentId/consultations
GET   /appointments/:appointmentId/consultations
PUT   /consultations/:id
POST  /consultations/:id/finalize
GET/POST /consultations/:id/prescriptions
PUT   /prescriptions/:id                  (new immutable version)
GET   /prescriptions/:id/pdf
GET   /follow-ups
POST  /consultations/:id/follow-ups
PATCH /follow-ups/:id/status
```

Public booking availability is exposed separately as
`GET /api/doctors/:id/availability?date=YYYY-MM-DD`.

Doctor appointment lists, updates, patient records, consultations, prescriptions,
and follow-ups are filtered by the authenticated doctor's assigned profile.
The doctor portal includes a mobile dashboard, paginated appointments and patient
lists, and read-only views of each assigned patient's allergies, medicines,
clinical notes, reports, visit history, and recorded status/medical-history changes.
The existing general appointment and patient-list APIs also scope doctor users
to their assigned patients. Schedule changes that would leave a confirmed,
checked-in, or pending appointment outside availability are rejected. Booking
availability now uses weekly schedules, breaks, slot duration, capacity, and
approved leave; doctors without a configured schedule retain the existing
booking time list. Approving leave does not remove existing appointments; the
Admin review response reports how many need follow-up.

Consultation edits after finalization require an amendment reason and create an
immutable before/after record. Prescription amendments create a new numbered
version and preserve a snapshot of the prior version. Consultation vitals
include height and oxygen saturation; BMI is calculated server-side from height
and weight. Prescription PDF output is generated by the authenticated API; the
current app exposes PDF preview in the web doctor portal. Medical record and
final laboratory report files can be downloaded by assigned doctors through the
authenticated API only when the stored file is inside `backend/private-uploads`.
The doctor app's report download button is currently web-only; no upload flow
has been added yet. Follow-up reminders are queued as pending in-app
notifications using the existing `notifications` table; automated reminder
delivery is not implemented.

## Railway production deployment

The Railway backend service must deploy this repository without recreating or
resetting MySQL. The repository root `railway.json` uses:

```text
Build: npm install --prefix backend
Start: npm --prefix backend start
Health: GET /api/health
```

Alternatively, set the Railway service Root Directory to `backend` and use
`backend/railway.json` or `npm install`, `npm start`.

Before deploy, verify the Railway MySQL service contains the existing
`medical_clinic` database and 65-table schema. Do not set a new MYSQL_DATABASE
value that creates or selects a different database. The backend accepts the
existing `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, and
`MYSQL_DATABASE` names, Railway's `MYSQLHOST`, `MYSQLPORT`, `MYSQLUSER`,
`MYSQLPASSWORD`, and `MYSQLDATABASE` names, or `MYSQL_URL`. Railway private
networking should be used for backend-to-MySQL traffic.

Production only listens on `HOST=0.0.0.0` and `process.env.PORT`. Never run
`db:setup`, `db:seed`, or `admin:create` automatically during Railway startup.
After backup and schema inspection, apply any future additive migration manually
with `npm run db:migrate`; the migration runner verifies checksums and leaves
existing rows and tables intact.

For persistent doctor, banner and report files, add a Railway Volume and set:

```text
UPLOADS_DIR=/data/uploads
PRIVATE_UPLOADS_DIR=/data/private-uploads
```

Mount the volume at `/data` and keep the private volume outside public static
routes. Railway restarts must not replace the volume contents.
