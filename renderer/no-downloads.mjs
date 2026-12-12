// The local adapter requires an existing pinned browser. Neither browser
// discovery nor a launch failure may resolve a version or download remotely.
function disabled() {
  throw new Error("offline_browser_required");
}
export {
  disabled as headHttpRequest,
  disabled as httpRequest,
  disabled as getJSON,
  disabled as getText,
  disabled as downloadFile,
};
