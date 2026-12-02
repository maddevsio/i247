export default `
    ALTER TABLE management_run ADD COLUMN launch_key TEXT;
    ALTER TABLE management_stop ADD COLUMN restart_key TEXT;
  `;
