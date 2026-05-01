# Ethara Project

A full-stack project and task management web app with authentication, role-based access control, REST APIs, and a file-backed NoSQL database.

## Run

```bash
npm start
```

Open `http://localhost:3000`.

## Demo Login

- Admin: `avery.043142@example.com` / `password123`
- Member: `mina.043142@example.com` / `password123`

## Notes

- The first signed-up user becomes an `Admin`.
- Later users can sign up as `Admin` or `Member`.
- Admins can create projects, assign members, create tasks, and update all task fields.
- Members can view projects they belong to and update the status of tasks assigned to them.
- Data is stored in `data/db.json`.

## REST API

- `POST /api/auth/signup`
- `POST /api/auth/login`
- `GET /api/me`
- `GET /api/users`
- `GET /api/dashboard`
- `GET /api/projects`
- `POST /api/projects` Admin
- `GET /api/projects/:id`
- `PUT /api/projects/:id` Admin
- `POST /api/projects/:id/members` Admin
- `POST /api/projects/:id/tasks`
- `PUT /api/tasks/:id`
