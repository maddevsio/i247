export default `
    CREATE TABLE workflow_notification (
      id TEXT PRIMARY KEY, event TEXT NOT NULL
    );
    CREATE TABLE workflow_notification_route (
      id TEXT NOT NULL REFERENCES workflow_notification(id), channel TEXT NOT NULL,
      sent INTEGER NOT NULL DEFAULT 0 CHECK (sent IN (0, 1)),
      PRIMARY KEY (id, channel)
    );
  `;
