// RecycleBinApp.jsx
// The Recycle Bin desktop icon previously opened "App not found" (it was
// never in the app registry). PrepIQ has no file-deletion flow yet, so this
// shows the honest empty state instead of invented deleted files.
import "../styles/app.css";

export default function RecycleBinApp() {
  return (
    <div className="todo-app">
      <h2>Recycle Bin</h2>
      <p className="todo-empty">
        The Recycle Bin is empty. Deleted files will appear here once file
        deletion is supported.
      </p>
    </div>
  );
}
