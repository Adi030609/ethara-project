const http = require("http");
const fs = require("fs/promises");
const path = require("path");
const crypto = require("crypto");

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const DB_DIR = path.join(ROOT, "data");
const DB_FILE = path.join(DB_DIR, "db.json");
const TOKEN_SECRET = process.env.TOKEN_SECRET || "dev-secret-change-me";

const STATUS = ["todo", "in-progress", "review", "done"];
const ROLES = ["Admin", "Member"];

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg"
};

async function ensureDb() {
  await fs.mkdir(DB_DIR, { recursive: true });
  try {
    await fs.access(DB_FILE);
  } catch {
    await writeDb({
      users: [],
      projects: [],
      memberships: [],
      tasks: []
    });
  }
}

async function readDb() {
  await ensureDb();
  return JSON.parse(await fs.readFile(DB_FILE, "utf8"));
}

async function writeDb(db) {
  await fs.writeFile(DB_FILE, JSON.stringify(db, null, 2));
}

function id(prefix) {
  return `${prefix}_${crypto.randomBytes(9).toString("hex")}`;
}

function now() {
  return new Date().toISOString();
}

function send(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(JSON.stringify(payload));
}

function fail(res, status, message, details = null) {
  send(res, status, { error: message, details });
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", chunk => {
      body += chunk;
      if (body.length > 1_000_000) {
        reject(new Error("Request body is too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.pbkdf2Sync(password, salt, 120000, 32, "sha256").toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(":");
  const candidate = hashPassword(password, salt).split(":")[1];
  return crypto.timingSafeEqual(Buffer.from(hash, "hex"), Buffer.from(candidate, "hex"));
}

function base64Url(input) {
  return Buffer.from(JSON.stringify(input)).toString("base64url");
}

function signToken(user) {
  const header = base64Url({ alg: "HS256", typ: "JWT" });
  const payload = base64Url({
    sub: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24
  });
  const signature = crypto
    .createHmac("sha256", TOKEN_SECRET)
    .update(`${header}.${payload}`)
    .digest("base64url");
  return `${header}.${payload}.${signature}`;
}

function verifyToken(token) {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;
  const expected = crypto
    .createHmac("sha256", TOKEN_SECRET)
    .update(`${header}.${payload}`)
    .digest("base64url");
  if (signature.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  if (data.exp < Math.floor(Date.now() / 1000)) return null;
  return data;
}

function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt
  };
}

function sanitizeText(value) {
  return typeof value === "string" ? value.trim() : "";
}

function validateEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

async function currentUser(req, db) {
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const decoded = verifyToken(token);
  if (!decoded) return null;
  return db.users.find(user => user.id === decoded.sub) || null;
}

function requireAdmin(user, res) {
  if (!user) {
    fail(res, 401, "Authentication required");
    return false;
  }
  if (user.role !== "Admin") {
    fail(res, 403, "Admin access required");
    return false;
  }
  return true;
}

function canAccessProject(db, user, projectId) {
  if (user.role === "Admin") return true;
  return db.memberships.some(member => member.projectId === projectId && member.userId === user.id);
}

function projectSummary(db, project) {
  const tasks = db.tasks.filter(task => task.projectId === project.id);
  const done = tasks.filter(task => task.status === "done").length;
  const members = db.memberships
    .filter(member => member.projectId === project.id)
    .map(member => db.users.find(user => user.id === member.userId))
    .filter(Boolean)
    .map(publicUser);
  return {
    ...project,
    members,
    taskCount: tasks.length,
    completedTaskCount: done,
    progress: tasks.length ? Math.round((done / tasks.length) * 100) : 0
  };
}

function enrichTask(db, task) {
  const assignee = task.assigneeId ? db.users.find(user => user.id === task.assigneeId) : null;
  return {
    ...task,
    assignee: assignee ? publicUser(assignee) : null,
    isOverdue: task.dueDate && task.status !== "done" ? new Date(task.dueDate) < new Date() : false
  };
}

async function handleApi(req, res, url) {
  const db = await readDb();
  const user = await currentUser(req, db);
  const method = req.method;
  const segments = url.pathname.split("/").filter(Boolean);

  if (method === "POST" && url.pathname === "/api/auth/signup") {
    const body = await parseBody(req);
    const name = sanitizeText(body.name);
    const email = sanitizeText(body.email).toLowerCase();
    const password = body.password || "";
    const role = db.users.length === 0 ? "Admin" : (ROLES.includes(body.role) ? body.role : "Member");
    const errors = {};
    if (name.length < 2) errors.name = "Name must be at least 2 characters";
    if (!validateEmail(email)) errors.email = "Enter a valid email";
    if (password.length < 8) errors.password = "Password must be at least 8 characters";
    if (db.users.some(existing => existing.email === email)) errors.email = "Email is already registered";
    if (Object.keys(errors).length) return fail(res, 422, "Validation failed", errors);

    const created = {
      id: id("usr"),
      name,
      email,
      role,
      passwordHash: hashPassword(password),
      createdAt: now()
    };
    db.users.push(created);
    await writeDb(db);
    return send(res, 201, { user: publicUser(created), token: signToken(created) });
  }

  if (method === "POST" && url.pathname === "/api/auth/login") {
    const body = await parseBody(req);
    const email = sanitizeText(body.email).toLowerCase();
    const userRecord = db.users.find(existing => existing.email === email);
    if (!userRecord || !verifyPassword(body.password || "", userRecord.passwordHash)) {
      return fail(res, 401, "Invalid email or password");
    }
    return send(res, 200, { user: publicUser(userRecord), token: signToken(userRecord) });
  }

  if (!user) return fail(res, 401, "Authentication required");

  if (method === "GET" && url.pathname === "/api/me") {
    return send(res, 200, { user: publicUser(user) });
  }

  if (method === "GET" && url.pathname === "/api/users") {
    return send(res, 200, { users: db.users.map(publicUser) });
  }

  if (method === "GET" && url.pathname === "/api/dashboard") {
    const accessibleProjects = db.projects.filter(project => canAccessProject(db, user, project.id));
    const accessibleIds = new Set(accessibleProjects.map(project => project.id));
    const tasks = db.tasks.filter(task => accessibleIds.has(task.projectId));
    const overdue = tasks.filter(task => task.dueDate && task.status !== "done" && new Date(task.dueDate) < new Date());
    return send(res, 200, {
      stats: {
        projects: accessibleProjects.length,
        tasks: tasks.length,
        completed: tasks.filter(task => task.status === "done").length,
        overdue: overdue.length
      },
      statusCounts: STATUS.reduce((acc, status) => {
        acc[status] = tasks.filter(task => task.status === status).length;
        return acc;
      }, {}),
      overdueTasks: overdue.slice(0, 8).map(task => enrichTask(db, task))
    });
  }

  if (method === "GET" && url.pathname === "/api/projects") {
    const projects = db.projects
      .filter(project => canAccessProject(db, user, project.id))
      .map(project => projectSummary(db, project));
    return send(res, 200, { projects });
  }

  if (method === "POST" && url.pathname === "/api/projects") {
    if (!requireAdmin(user, res)) return;
    const body = await parseBody(req);
    const name = sanitizeText(body.name);
    const description = sanitizeText(body.description);
    const memberIds = Array.isArray(body.memberIds) ? body.memberIds : [];
    const errors = {};
    if (name.length < 3) errors.name = "Project name must be at least 3 characters";
    if (Object.keys(errors).length) return fail(res, 422, "Validation failed", errors);

    const project = {
      id: id("prj"),
      name,
      description,
      ownerId: user.id,
      createdAt: now(),
      updatedAt: now()
    };
    db.projects.push(project);
    const uniqueMembers = new Set([user.id, ...memberIds.filter(memberId => db.users.some(u => u.id === memberId))]);
    for (const memberId of uniqueMembers) {
      db.memberships.push({ id: id("mem"), projectId: project.id, userId: memberId, createdAt: now() });
    }
    await writeDb(db);
    return send(res, 201, { project: projectSummary(db, project) });
  }

  if (segments[1] === "projects" && segments[2]) {
    const projectId = segments[2];
    const project = db.projects.find(item => item.id === projectId);
    if (!project) return fail(res, 404, "Project not found");
    if (!canAccessProject(db, user, projectId)) return fail(res, 403, "Project access denied");

    if (method === "GET" && segments.length === 3) {
      const tasks = db.tasks.filter(task => task.projectId === projectId).map(task => enrichTask(db, task));
      return send(res, 200, { project: projectSummary(db, project), tasks });
    }

    if (method === "PUT" && segments.length === 3) {
      if (!requireAdmin(user, res)) return;
      const body = await parseBody(req);
      const name = sanitizeText(body.name);
      const description = sanitizeText(body.description);
      if (name.length < 3) return fail(res, 422, "Validation failed", { name: "Project name must be at least 3 characters" });
      project.name = name;
      project.description = description;
      project.updatedAt = now();
      await writeDb(db);
      return send(res, 200, { project: projectSummary(db, project) });
    }

    if (method === "POST" && segments[3] === "members") {
      if (!requireAdmin(user, res)) return;
      const body = await parseBody(req);
      const memberIds = Array.isArray(body.memberIds) ? body.memberIds : [];
      db.memberships = db.memberships.filter(member => member.projectId !== projectId);
      for (const memberId of new Set([project.ownerId, ...memberIds])) {
        if (db.users.some(candidate => candidate.id === memberId)) {
          db.memberships.push({ id: id("mem"), projectId, userId: memberId, createdAt: now() });
        }
      }
      await writeDb(db);
      return send(res, 200, { project: projectSummary(db, project) });
    }

    if (method === "POST" && segments[3] === "tasks") {
      if (user.role !== "Admin" && !canAccessProject(db, user, projectId)) return fail(res, 403, "Project access denied");
      const body = await parseBody(req);
      const title = sanitizeText(body.title);
      const description = sanitizeText(body.description);
      const assigneeId = sanitizeText(body.assigneeId);
      const dueDate = sanitizeText(body.dueDate);
      const priority = ["Low", "Medium", "High"].includes(body.priority) ? body.priority : "Medium";
      const errors = {};
      if (title.length < 3) errors.title = "Task title must be at least 3 characters";
      if (assigneeId && !db.memberships.some(member => member.projectId === projectId && member.userId === assigneeId)) {
        errors.assigneeId = "Assignee must be a project member";
      }
      if (dueDate && Number.isNaN(new Date(dueDate).getTime())) errors.dueDate = "Enter a valid due date";
      if (Object.keys(errors).length) return fail(res, 422, "Validation failed", errors);
      const task = {
        id: id("tsk"),
        projectId,
        title,
        description,
        assigneeId: assigneeId || null,
        status: STATUS.includes(body.status) ? body.status : "todo",
        priority,
        dueDate: dueDate || null,
        createdBy: user.id,
        createdAt: now(),
        updatedAt: now()
      };
      db.tasks.push(task);
      project.updatedAt = now();
      await writeDb(db);
      return send(res, 201, { task: enrichTask(db, task) });
    }
  }

  if (segments[1] === "tasks" && segments[2]) {
    const task = db.tasks.find(item => item.id === segments[2]);
    if (!task) return fail(res, 404, "Task not found");
    if (!canAccessProject(db, user, task.projectId)) return fail(res, 403, "Task access denied");

    if (method === "PUT") {
      const body = await parseBody(req);
      if (body.status && !STATUS.includes(body.status)) {
        return fail(res, 422, "Validation failed", { status: "Unsupported status" });
      }
      if (user.role !== "Admin" && task.assigneeId !== user.id) {
        return fail(res, 403, "Members can only update tasks assigned to them");
      }
      if (user.role === "Admin") {
        const title = body.title === undefined ? task.title : sanitizeText(body.title);
        if (title.length < 3) return fail(res, 422, "Validation failed", { title: "Task title must be at least 3 characters" });
        task.title = title;
        task.description = body.description === undefined ? task.description : sanitizeText(body.description);
        task.priority = ["Low", "Medium", "High"].includes(body.priority) ? body.priority : task.priority;
        task.dueDate = body.dueDate === undefined ? task.dueDate : sanitizeText(body.dueDate) || null;
        if (task.dueDate && Number.isNaN(new Date(task.dueDate).getTime())) {
          return fail(res, 422, "Validation failed", { dueDate: "Enter a valid due date" });
        }
        if (body.assigneeId !== undefined) {
          const assigneeId = sanitizeText(body.assigneeId);
          if (assigneeId && !db.memberships.some(member => member.projectId === task.projectId && member.userId === assigneeId)) {
            return fail(res, 422, "Validation failed", { assigneeId: "Assignee must be a project member" });
          }
          task.assigneeId = assigneeId || null;
        }
      }
      task.status = body.status || task.status;
      task.updatedAt = now();
      await writeDb(db);
      return send(res, 200, { task: enrichTask(db, task) });
    }
  }

  fail(res, 404, "API route not found");
}

async function serveStatic(req, res, url) {
  const requested = url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname);
  const resolved = path.normalize(path.join(PUBLIC_DIR, requested));
  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }
  try {
    const data = await fs.readFile(resolved);
    res.writeHead(200, {
      "Content-Type": mimeTypes[path.extname(resolved)] || "application/octet-stream"
    });
    res.end(data);
  } catch {
    const index = await fs.readFile(path.join(PUBLIC_DIR, "index.html"));
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(index);
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
    } else {
      await serveStatic(req, res, url);
    }
  } catch (error) {
    fail(res, 500, error.message || "Unexpected server error");
  }
});

server.listen(PORT, async () => {
  await ensureDb();
  console.log(`Project Command Center running at http://localhost:${PORT}`);
});
