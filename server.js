require("dotenv").config();
const express = require("express");
const cors = require("cors");
const twilio = require("twilio");

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: false }));

// ─── Twilio Clients ────────────────────────────────────────────────────────
const twilioClient = twilio(
  process.env.TWILIO_ACCOUNT_SID,
  process.env.TWILIO_AUTH_TOKEN
);

const AccessToken = twilio.jwt.AccessToken;
const VoiceGrant = AccessToken.VoiceGrant;

// ─── Health Check ──────────────────────────────────────────────────────────
app.get("/", (req, res) => {
  res.json({ status: "SIP Backend is running ✅" });
});

// ─── ENDPOINT 1: Generate Access Token ────────────────────────────────────
// Flutter calls this on app start to authenticate with Twilio Voice SDK
app.get("/token", (req, res) => {
  try {
    const identity = req.query.identity || "flutter-user";

    const token = new AccessToken(
      process.env.TWILIO_ACCOUNT_SID,
      process.env.TWILIO_API_KEY,
      process.env.TWILIO_API_SECRET,
      { identity }
    );

    const voiceGrant = new VoiceGrant({
      outgoingApplicationSid: process.env.TWILIO_TWIML_APP_SID,
      incomingAllow: true, // Allow incoming calls to this device
    });

    token.addGrant(voiceGrant);

    console.log(`✅ Token generated for identity: ${identity}`);
    res.json({ token: token.toJwt(), identity });
  } catch (err) {
    console.error("❌ Token generation error:", err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─── ENDPOINT 2: Outbound Call (TwiML response) ───────────────────────────
// Twilio hits this when a Flutter user places an outbound call
// Returns TwiML instructions telling Twilio what to do with the call
app.post("/voice", (req, res) => {
  const twiml = new twilio.twiml.VoiceResponse();
  const to = req.body.To;

  console.log(`📞 Outbound call request to: ${to}`);

  if (!to) {
    twiml.say("No destination number provided.");
    return res.type("text/xml").send(twiml.toString());
  }

  const dial = twiml.dial({
    callerId: process.env.TWILIO_PHONE_NUMBER,
    answerOnBridge: true,
  });

  // If 'to' looks like a phone number, dial it directly
  // Otherwise treat it as a Twilio client identity (app-to-app call)
  if (to.startsWith("+") || /^\d+$/.test(to)) {
    dial.number(to);
  } else {
    dial.client(to);
  }

  console.log(`✅ TwiML generated for call to: ${to}`);
  res.type("text/xml").send(twiml.toString());
});

// ─── ENDPOINT 3: Incoming Call Handler ────────────────────────────────────
// Twilio hits this when someone calls YOUR Twilio number
// We route the call to the Flutter app client
app.post("/incoming", (req, res) => {
  const twiml = new twilio.twiml.VoiceResponse();
  const from = req.body.From;

  console.log(`📲 Incoming call from: ${from}`);

  const dial = twiml.dial();
  // Route to your Flutter app client identity
  // Change "flutter-user" to match whatever identity your Flutter app uses
  dial.client("flutter-user");

  console.log("✅ Routing incoming call to flutter-user client");
  res.type("text/xml").send(twiml.toString());
});

// ─── ENDPOINT 4: Send SMS ─────────────────────────────────────────────────
// Flutter sends a POST here with { to, message } to send an SMS
app.post("/sms/send", async (req, res) => {
  const { to, message } = req.body;

  if (!to || !message) {
    return res.status(400).json({ error: "Missing 'to' or 'message' in request body" });
  }

  console.log(`💬 Sending SMS to: ${to}`);

  try {
    const result = await twilioClient.messages.create({
      body: message,
      from: process.env.TWILIO_PHONE_NUMBER,
      to,
    });

    console.log(`✅ SMS sent! SID: ${result.sid}`);
    res.json({ success: true, sid: result.sid });
  } catch (err) {
    console.error("❌ SMS error:", err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─── ENDPOINT 5: Receive SMS Webhook ──────────────────────────────────────
// Twilio hits this when your Twilio number receives an SMS
// You can store this in a DB or forward via websocket to Flutter
app.post("/sms/receive", (req, res) => {
  const from = req.body.From;
  const body = req.body.Body;

  console.log(`📨 SMS received from ${from}: ${body}`);

  // TODO: Save to database or push to Flutter via websocket/FCM
  // For now we just log and acknowledge
  const twiml = new twilio.twiml.MessagingResponse();
  // Uncomment to send an auto-reply:
  // twiml.message("Message received!");

  res.type("text/xml").send(twiml.toString());
});

// ─── ENDPOINT 6: Get SMS History (optional) ───────────────────────────────
// Fetch past SMS messages from Twilio logs
app.get("/sms/history", async (req, res) => {
  try {
    const messages = await twilioClient.messages.list({ limit: 50 });
    const formatted = messages.map((m) => ({
      sid: m.sid,
      from: m.from,
      to: m.to,
      body: m.body,
      status: m.status,
      direction: m.direction,
      dateSent: m.dateSent,
    }));
    res.json({ messages: formatted });
  } catch (err) {
    console.error("❌ SMS history error:", err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─── Start Server ──────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🚀 SIP Backend running on port ${PORT}`);
  console.log(`   GET  /          → health check`);
  console.log(`   GET  /token     → generate Twilio access token`);
  console.log(`   POST /voice     → outbound call TwiML handler`);
  console.log(`   POST /incoming  → incoming call handler`);
  console.log(`   POST /sms/send  → send SMS`);
  console.log(`   POST /sms/receive → receive SMS webhook`);
  console.log(`   GET  /sms/history → fetch SMS history`);
});