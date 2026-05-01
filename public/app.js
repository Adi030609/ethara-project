const app = document.querySelector("#app");
const state = {
  token: localStorage.getItem("token") || "",
  user: JSON.parse(localStorage.getItem("user") || "null"),
  route: "dashboard",
  projects: [],
  users: [],
  selectedProjectId: null,
  projectDetail: null,
  dashboard: null,
  modal: null,
  authMode: "login",
  error: ""
};

const statusLabels = {
  "todo": "To do",
  "in-progress": "In progress",
  "review": "Review",
  "done": "Done"
};

const api = async (url, options = {}) => {
  const response = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
      ...(options.headers || {})
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Request failed");
  return data;
};

const initials = name => name.split(" ").map(part => part[0]).slice(0, 2).join("").toUpperCase();
const fmt = date => date ? new Date(date).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "No date";
const isAdmin = () => state.user?.role === "Admin";

async function loadData() {
  if (!state.token) return render();
  try {
    const [dashboard, projects, users] = await Promise.all([
      api("/api/dashboard"),
      api("/api/projects"),
      api("/api/users")
    ]);
    state.dashboard = dashboard;
    state.projects = projects.projects;
    state.users = users.users;
    if (!state.selectedProjectId && state.projects[0]) state.selectedProjectId = state.projects[0].id;
    if (state.selectedProjectId) {
      state.projectDetail = await api(`/api/projects/${state.selectedProjectId}`);
    }
    state.error = "";
  } catch (error) {
    state.error = error.message;
  }
  render();
}

function persistAuth(data) {
  state.token = data.token;
  state.user = data.user;
  localStorage.setItem("token", state.token);
  localStorage.setItem("user", JSON.stringify(state.user));
}

function logout() {
  localStorage.removeItem("token");
  localStorage.removeItem("user");
  Object.assign(state, { token: "", user: null, route: "dashboard", projects: [], projectDetail: null });
  render();
}

function field(name, label, type = "text", value = "", attrs = "") {
  return `
    <div class="field">
      <label for="${name}">${label}</label>
      <input id="${name}" name="${name}" type="${type}" value="${value}" ${attrs} />
    </div>
  `;
}

function renderAuth() {
  app.innerHTML = `
    <section class="auth-screen">
      <div class="auth-hero">
        <div class="brand"><span class="brand-mark">EP</span><span>Ethara Project</span></div>
        <div>
          <h1>Ethara Project</h1>
          <p class="subtle">A focused workspace for teams to create projects, assign work, control access, and keep delivery visible.</p>
        </div>
        <p class="subtle"></p>
      </div>
      <div class="auth-panel">
        <form class="auth-box" id="authForm">
          <h2>${state.authMode === "login" ? "Welcome back" : "Create your account"}</h2>
          <p class="subtle">${state.authMode === "login" ? "Sign in to your team workspace." : "Start a new workspace or join as a member."}</p>
          <div class="auth-tabs">
            <button type="button" class="${state.authMode === "login" ? "active" : ""}" data-auth="login">Login</button>
            <button type="button" class="${state.authMode === "signup" ? "active" : ""}" data-auth="signup">Signup</button>
          </div>
          <div class="form-grid">
            ${state.authMode === "signup" ? field("name", "Full name") : ""}
            ${field("email", "Email", "email", "", "required")}
            ${field("password", "Password", "password", "", "required minlength='8'")}
            ${state.authMode === "signup" ? `
              <div class="field">
                <label for="role">Role</label>
                <select id="role" name="role">
                  <option>Member</option>
                  <option>Admin</option>
                </select>
              </div>
            ` : ""}
            <button class="btn" type="submit">${state.authMode === "login" ? "Login" : "Create account"}</button>
          </div>
          ${state.error ? `<div class="notice">${state.error}</div>` : ""}
        </form>
      </div>
    </section>
  `;

  document.querySelectorAll("[data-auth]").forEach(button => {
    button.addEventListener("click", () => {
      state.authMode = button.dataset.auth;
      state.error = "";
      renderAuth();
    });
  });

  document.querySelector("#authForm").addEventListener("submit", async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payload = Object.fromEntries(form.entries());
    try {
      const data = await api(`/api/auth/${state.authMode}`, {
        method: "POST",
        body: JSON.stringify(payload)
      });
      persistAuth(data);
      await loadData();
    } catch (error) {
      state.error = error.message;
      renderAuth();
    }
  });
}

function shell(content) {
  return `
    <section class="shell">
      <aside class="sidebar">
        <div class="brand"><span class="brand-mark">EP</span><span>Ethara Project</span></div>
        <div class="user-panel">
          <div class="eyebrow">Signed in</div>
          <div class="user-name">${state.user.name}</div>
          <div class="meta">${state.user.email}</div>
          <span class="role-pill">${state.user.role}</span>
        </div>
        <nav class="nav">
          <button class="${state.route === "dashboard" ? "active" : ""}" data-route="dashboard">Dashboard</button>
          <button class="${state.route === "projects" ? "active" : ""}" data-route="projects">Projects</button>
          <button class="${state.route === "tasks" ? "active" : ""}" data-route="tasks">Tasks</button>
          <button class="${state.route === "team" ? "active" : ""}" data-route="team">Team</button>
        </nav>
        <button class="ghost-dark" id="logout">Logout</button>
      </aside>
      <section class="main">${content}</section>
    </section>
  `;
}

function topbar(title, subtitle, actions = "") {
  return `
    <div class="topbar">
      <div>
        <h1>${title}</h1>
        <p class="subtle">${subtitle}</p>
      </div>
      <div class="actions">${actions}</div>
    </div>
  `;
}

function metrics() {
  const stats = state.dashboard?.stats || { projects: 0, tasks: 0, completed: 0, overdue: 0 };
  return `
    <div class="grid metrics">
      <div class="metric"><span>Projects</span><strong>${stats.projects}</strong></div>
      <div class="metric"><span>Tasks</span><strong>${stats.tasks}</strong></div>
      <div class="metric"><span>Completed</span><strong>${stats.completed}</strong></div>
      <div class="metric"><span>Overdue</span><strong>${stats.overdue}</strong></div>
    </div>
  `;
}

function renderDashboard() {
  const statusCounts = state.dashboard?.statusCounts || {};
  const overdue = state.dashboard?.overdueTasks || [];
  return `
    ${topbar("Delivery dashboard", "Track workload, overdue tasks, and project momentum from one command surface.", isAdmin() ? `<button class="btn" data-modal="project">New project</button><button class="btn secondary" data-modal="task">New task</button>` : "")}
    ${metrics()}
    <div class="grid content-grid">
      <div class="panel">
        <div class="panel-header"><h2>Status distribution</h2></div>
        <div class="grid">
          ${Object.entries(statusLabels).map(([key, label]) => `
            <div>
              <div class="project-head"><strong>${label}</strong><span>${statusCounts[key] || 0}</span></div>
              <div class="progress"><span style="width:${Math.min(100, (statusCounts[key] || 0) * 18)}%"></span></div>
            </div>
          `).join("")}
        </div>
      </div>
      <div class="panel">
        <div class="panel-header"><h2>Overdue focus</h2></div>
        <div class="grid">
          ${overdue.length ? overdue.map(taskCard).join("") : `<div class="empty">No overdue work. The board is calm.</div>`}
        </div>
      </div>
    </div>
  `;
}

function projectCard(project) {
  return `
    <article class="project-card">
      <div class="project-head">
        <div>
          <h3>${project.name}</h3>
          <p class="meta">${project.description || "No description yet."}</p>
        </div>
        <strong>${project.progress}%</strong>
      </div>
      <div class="progress"><span style="width:${project.progress}%"></span></div>
      <div class="project-head">
        <div class="avatars">${project.members.slice(0, 5).map(member => `<span class="avatar" title="${member.name}">${initials(member.name)}</span>`).join("")}</div>
        <button class="btn secondary" data-open-project="${project.id}">Open</button>
      </div>
      <p class="meta">${project.taskCount} tasks · ${project.completedTaskCount} complete</p>
    </article>
  `;
}

function renderProjects() {
  return `
    ${topbar("Project portfolio", "Create projects, manage access, and inspect progress across teams.", isAdmin() ? `<button class="btn" data-modal="project">New project</button>` : "")}
    <div class="grid project-list">
      ${state.projects.length ? state.projects.map(projectCard).join("") : `<div class="empty">No projects yet.</div>`}
    </div>
  `;
}

function taskCard(task) {
  return `
    <article class="task-card">
      <h3>${task.title}</h3>
      <p class="meta">${task.description || "No description."}</p>
      <div class="task-meta">
        <span class="status-pill ${task.status}">${statusLabels[task.status]}</span>
        <span class="priority-pill ${task.priority}">${task.priority}</span>
        ${task.isOverdue ? `<span class="priority-pill High">Overdue</span>` : ""}
      </div>
      <p class="meta">Assigned to ${task.assignee?.name || "Unassigned"} · Due ${fmt(task.dueDate)}</p>
      <div class="select-row">
        <select data-status-task="${task.id}">
          ${Object.entries(statusLabels).map(([value, label]) => `<option value="${value}" ${task.status === value ? "selected" : ""}>${label}</option>`).join("")}
        </select>
      </div>
    </article>
  `;
}

function renderTasks() {
  const project = state.projectDetail?.project;
  const tasks = state.projectDetail?.tasks || [];
  return `
    ${topbar("Task board", "Assign owners, update status, and move delivery forward.", isAdmin() ? `<button class="btn" data-modal="task">New task</button>` : "")}
    <div class="panel" style="margin-bottom:18px">
      <div class="field">
        <label for="projectSelect">Project</label>
        <select id="projectSelect">
          ${state.projects.map(item => `<option value="${item.id}" ${state.selectedProjectId === item.id ? "selected" : ""}>${item.name}</option>`).join("")}
        </select>
      </div>
    </div>
    ${project ? `
      <div class="grid task-board">
        ${Object.keys(statusLabels).map(status => `
          <div class="column">
            <div class="column-title">${statusLabels[status]}</div>
            ${tasks.filter(task => task.status === status).map(taskCard).join("") || `<div class="empty">No tasks</div>`}
          </div>
        `).join("")}
      </div>
    ` : `<div class="empty">Create a project to start assigning tasks.</div>`}
  `;
}

function renderTeam() {
  return `
    ${topbar("Team directory", "View every workspace user and their role-based access level.")}
    <div class="panel">
      <div class="grid">
        ${state.users.map(user => `
          <div class="project-head">
            <div>
              <strong>${user.name}</strong>
              <p class="meta">${user.email}</p>
            </div>
            <span class="role-pill" style="background:${user.role === "Admin" ? "var(--cobalt)" : "var(--mint)"}">${user.role}</span>
          </div>
        `).join("")}
      </div>
    </div>
  `;
}

function renderModal() {
  if (!state.modal) return "";
  const close = `<button class="icon-btn" data-close-modal aria-label="Close">×</button>`;
  if (state.modal === "project") {
    return `
      <div class="modal-backdrop">
        <form class="modal form-grid" id="projectForm">
          <div class="modal-head"><h2>New project</h2>${close}</div>
          ${field("name", "Project name", "text", "", "required minlength='3'")}
          <div class="field"><label for="description">Description</label><textarea id="description" name="description"></textarea></div>
          <div class="field">
            <label for="memberIds">Members</label>
            <select id="memberIds" name="memberIds" multiple>
              ${state.users.map(user => `<option value="${user.id}">${user.name} · ${user.role}</option>`).join("")}
            </select>
          </div>
          <button class="btn" type="submit">Create project</button>
        </form>
      </div>
    `;
  }
  return `
    <div class="modal-backdrop">
      <form class="modal form-grid" id="taskForm">
        <div class="modal-head"><h2>New task</h2>${close}</div>
        <div class="field">
          <label for="projectId">Project</label>
          <select id="projectId" name="projectId" required>
            ${state.projects.map(project => `<option value="${project.id}" ${state.selectedProjectId === project.id ? "selected" : ""}>${project.name}</option>`).join("")}
          </select>
        </div>
        ${field("title", "Task title", "text", "", "required minlength='3'")}
        <div class="field"><label for="description">Description</label><textarea id="description" name="description"></textarea></div>
        <div class="grid two">
          <div class="field">
            <label for="assigneeId">Assignee</label>
            <select id="assigneeId" name="assigneeId">
              <option value="">Unassigned</option>
              ${state.users.map(user => `<option value="${user.id}">${user.name}</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label for="priority">Priority</label>
            <select id="priority" name="priority"><option>Medium</option><option>High</option><option>Low</option></select>
          </div>
        </div>
        <div class="grid two">
          ${field("dueDate", "Due date", "date")}
          <div class="field">
            <label for="status">Status</label>
            <select id="status" name="status">
              ${Object.entries(statusLabels).map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}
            </select>
          </div>
        </div>
        <button class="btn" type="submit">Create task</button>
      </form>
    </div>
  `;
}

function wireEvents() {
  document.querySelector("#logout")?.addEventListener("click", logout);
  document.querySelectorAll("[data-route]").forEach(button => {
    button.addEventListener("click", () => {
      state.route = button.dataset.route;
      render();
    });
  });
  document.querySelectorAll("[data-modal]").forEach(button => {
    button.addEventListener("click", () => {
      state.modal = button.dataset.modal;
      render();
    });
  });
  document.querySelector("[data-close-modal]")?.addEventListener("click", event => {
    event.preventDefault();
    state.modal = null;
    render();
  });
  document.querySelectorAll("[data-open-project]").forEach(button => {
    button.addEventListener("click", async () => {
      state.selectedProjectId = button.dataset.openProject;
      state.route = "tasks";
      await loadData();
    });
  });
  document.querySelector("#projectSelect")?.addEventListener("change", async event => {
    state.selectedProjectId = event.target.value;
    await loadData();
  });
  document.querySelector("#projectForm")?.addEventListener("submit", async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const memberIds = Array.from(event.currentTarget.memberIds.selectedOptions).map(option => option.value);
    await api("/api/projects", {
      method: "POST",
      body: JSON.stringify({ name: form.get("name"), description: form.get("description"), memberIds })
    });
    state.modal = null;
    await loadData();
  });
  document.querySelector("#taskForm")?.addEventListener("submit", async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const projectId = form.get("projectId");
    await api(`/api/projects/${projectId}/tasks`, {
      method: "POST",
      body: JSON.stringify(Object.fromEntries(form.entries()))
    });
    state.selectedProjectId = projectId;
    state.modal = null;
    await loadData();
  });
  document.querySelectorAll("[data-status-task]").forEach(select => {
    select.addEventListener("change", async event => {
      try {
        await api(`/api/tasks/${select.dataset.statusTask}`, {
          method: "PUT",
          body: JSON.stringify({ status: event.target.value })
        });
        await loadData();
      } catch (error) {
        state.error = error.message;
        render();
      }
    });
  });
}

function render() {
  if (!state.token || !state.user) return renderAuth();
  const routes = {
    dashboard: renderDashboard,
    projects: renderProjects,
    tasks: renderTasks,
    team: renderTeam
  };
  app.innerHTML = shell(`${routes[state.route]()}${state.error ? `<div class="notice">${state.error}</div>` : ""}${renderModal()}`);
  wireEvents();
}

render();
loadData();
