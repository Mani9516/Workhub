# WorkHub: Employee Self-Service Portal

React (Vite) + Material UI, FastAPI + SQLAlchemy, Postgres, JWT + bcrypt. Built for Vercel.

> Status: first version, not yet run or tested end to end. Do not store real employee data in it.

## Roles
| Action | Employee | Manager | HR |
|---|---|---|---|
| Apply for leave, view own leave and courses | Yes | Yes | Yes |
| Update own course progress (up to 99%) | Yes | Yes | Yes |
| Mark a course complete | No | No | Yes |
| See all employees, add an employee | No | Yes | Yes |
| Assign courses, give leave to others | No | Yes | Yes |
| Approve or reject others' leave | No | Yes | Yes |
| Decide bereavement and optional leave | No | No | Yes |
| View payroll status | Own | Own | Everyone |
| Mark payroll paid | No | No | Yes |

## Project layout
- `api/index.py`: backend, database models and role checks
- `src/main.jsx`: React frontend
- `vercel.json`: sends `/api/*` requests to the backend
- `requirements.txt`, `package.json`: dependencies

## Environment variables
| Name | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string |
| `SECRET_KEY` | Signs login tokens; a random value of at least 32 characters |
| `SEED_PASSWORD` | Password for the first three accounts (8+ characters) |

Generate a secret key: `python -c "import secrets; print(secrets.token_urlsafe(48))"`

Never commit these values to GitHub.

## Deploy to Vercel
1. Push this folder to a GitHub repository.
2. In Vercel, import the repository and choose the Vite framework.
3. Create a Postgres database (for example Neon, from Vercel's Storage section).
4. Add the three environment variables.
5. Redeploy.

On an empty database the app creates `employee@workhub.local`, `manager@workhub.local` and `hr@workhub.local`, all using `SEED_PASSWORD`.

## Run locally
Requires Node.js, Python and the Vercel CLI (`npm i -g vercel`).

1. `npm install`
2. Put the three variables in a `.env` file.
3. `vercel dev`

`npm run dev` alone starts only the frontend, so sign-in will not work.

## API
All routes except login need `Authorization: Bearer <token>`. Tokens last 8 hours.

| Method and path | Purpose |
|---|---|
| `POST /api/login` | Sign in |
| `GET /api/data` | Data visible to your role |
| `POST /api/users` | Add employee |
| `POST /api/users/{id}/leave` | Give leave days |
| `POST /api/leaves` | Apply for leave |
| `PATCH /api/leaves/{id}` | Approve or reject |
| `POST /api/courses` | Assign course |
| `PATCH /api/courses/{id}` | Update progress |
| `POST /api/payroll/{id}` | Mark current month paid |

## Not included yet
Attendance, work from home, profile, career, wellness, compliance, Echo assistant, email codes, Docker Compose, password changes, login rate limiting and automated tests.
