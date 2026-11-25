const path = require("path");
const express = require("express");
const app = express();
app.use(express.static(path.join(__dirname, "public")));

app.get("/", function (req, res) {
  res.sendFile(path.join(__dirname, "public/index.html"));
});
app.listen(6769, () =>
  console.log(
    "Server is running on Port 6769, visit http://localhost:6769/ or http://127.0.0.1:6769 to access your website",
  ),
);
