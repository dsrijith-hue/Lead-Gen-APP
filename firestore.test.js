const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const { test, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");

let testEnv;
const PROJECT_ID = process.env.GCP_PROJECT || "demo-no-project";
const ALICE_UID = "alice_leadgen_01";
const BOB_UID = "bob_leadgen_02";

const [emulatorHost, emulatorPortStr] = (
  process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085"
).split(":");
const emulatorPort = parseInt(emulatorPortStr, 10);

function validConfigPayload(uid, timestamp = new Date(Date.now() - 5000)) {
  return {
    userId: uid,
    displayName: "Alice Enterprise",
    email: "alice@example.com",
    continuousSyncEnabled: true,
    syncIntervalMinutes: 30,
    enabledSources: ["LinkedIn", "Job Portals", "Tender Portals", "Public RFPs"],
    targetRegions: ["North America", "Europe", "APAC"],
    targetSignals: ["Cloud Migration", "SOC", "Cybersecurity", "Infrastructure"],
    n8nWebhookUrl: "https://n8n.example.com/webhook/leadgen",
    apolloClayEndpoint: "",
    zohoCrmWebhookUrl: "https://flow.zoho.com/webhook/leads",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function validLeadPayload(uid, timestamp = new Date(Date.now() - 5000)) {
  return {
    userId: uid,
    companyName: "ABC Technologies",
    industry: "IT & Technology",
    country: "United Kingdom",
    region: "Europe",
    companySize: "1,000-5,000 employees",
    websiteUrl: "https://abctech.example.com",
    sourcePlatform: "LinkedIn",
    sourceReference: "VP Cloud Engineering hiring post — Multi-region AWS migration",
    signalCategory: "Cloud Migration",
    buyingSignalSummary: "Migrating legacy on-prem ERP workloads to hybrid cloud with 24/7 SOC monitoring.",
    verificationStatus: "VERIFIED",
    verificationEvidence: "Explicit cloud RFx requirement published by VP Cloud.",
    scoreTier: "HOT",
    scoreNumeric: 92,
    decisionMakerName: "Claire Thornton",
    decisionMakerTitle: "VP Cloud Engineering",
    decisionMakerEmail: "c.thornton@abctech.example.com",
    decisionMakerPhone: "+44 20 7946 0123",
    decisionMakerLinkedIn: "linkedin.com/in/claire-thornton-cloud",
    followUpStatus: "PENDING",
    followUpNote: "Schedule architecture discovery call this week.",
    crmSyncStatus: "NOT_SYNCED",
    estimatedDealValue: "$180K - $320K",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function validSyncRunPayload(uid, timestamp = new Date(Date.now() - 5000)) {
  return {
    userId: uid,
    triggerType: "MANUAL",
    status: "COMPLETED",
    sourcesScanned: ["LinkedIn", "Public RFPs"],
    leadsDiscovered: 4,
    hotLeadsFound: 2,
    summary: "Discovered 4 global enterprise leads across Europe and North America.",
    createdAt: timestamp,
  };
}

before(async () => {
  const rules = fs.readFileSync("./firestore.rules", "utf8");
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules,
      host: emulatorHost,
      port: emulatorPort,
    },
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

beforeEach(async () => {
  if (testEnv) {
    await testEnv.clearFirestore();
  }
});

test("Unauthenticated users are denied all access across users, leads, and syncRuns", async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  await assertFails(unauthDb.collection("users").doc(ALICE_UID).get());
  await assertFails(
    unauthDb.collection("users").doc(ALICE_UID).set(validConfigPayload(ALICE_UID))
  );
  await assertFails(
    unauthDb.collection("users").doc(ALICE_UID).collection("leads").get()
  );
  await assertFails(
    unauthDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("leads")
      .doc("lead_1")
      .set(validLeadPayload(ALICE_UID))
  );
  await assertFails(
    unauthDb.collection("users").doc(ALICE_UID).collection("syncRuns").get()
  );
});

test("User workspace config: owner create, partial updates, and negative security bounds", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const created = new Date(Date.now() - 10000);

  // Create matches LeadRepository.ensureWorkspaceConfig
  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).set(validConfigPayload(ALICE_UID, created))
  );
  await assertSucceeds(aliceDb.collection("users").doc(ALICE_UID).get());

  // Listing /users is strictly forbidden
  await assertFails(aliceDb.collection("users").get());

  // Action 1 partial update matches LeadRepository.updateWorkspaceSettings
  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).update({
      displayName: "Alice Ops",
      continuousSyncEnabled: false,
      syncIntervalMinutes: 60,
      enabledSources: ["LinkedIn", "Public RFPs", "News"],
      targetRegions: ["North America", "APAC"],
      targetSignals: ["Cloud Migration", "SOC"],
      n8nWebhookUrl: "https://n8n.example.com/hook/v2",
      apolloClayEndpoint: "https://clay.example.com/enrich",
      zohoCrmWebhookUrl: "https://flow.zoho.com/hook/v2",
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  // Action 2 partial update matches LeadRepository.recordLastSync
  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).update({
      lastSyncAt: new Date(Date.now() - 500),
      updatedAt: new Date(Date.now() - 500),
    })
  );

  // Reject immutable createdAt modification
  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).update({
      createdAt: new Date(Date.now() - 500),
      updatedAt: new Date(Date.now() - 500),
    })
  );

  // Reject shadow/ghost field injection
  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).update({
      isAdmin: true,
      updatedAt: new Date(Date.now() - 500),
    })
  );

  // Reject future timestamp tampering
  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).update({
      lastSyncAt: new Date(Date.now() + 60000),
      updatedAt: new Date(Date.now() - 500),
    })
  );
});

test("Leads subcollection: owner create, list, partial updates, delete, and strict validation", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const created = new Date(Date.now() - 10000);
  const leadRef = aliceDb
    .collection("users")
    .doc(ALICE_UID)
    .collection("leads")
    .doc("lead_abc_01");

  // Empty subcollection list query (matches LeadRepository.observeLeads)
  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).collection("leads").get()
  );

  // Valid create (no @DocumentId `id` field)
  await assertSucceeds(leadRef.set(validLeadPayload(ALICE_UID, created)));
  await assertSucceeds(leadRef.get());

  // Action 1: follow-up update (matches LeadRepository.updateLeadFollowUp)
  await assertSucceeds(
    leadRef.update({
      followUpStatus: "CONTACTED",
      followUpNote: "Sent executive Cloud Migration brief to VP Cloud.",
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  // Action 2: CRM sync update (matches LeadRepository.updateLeadCrmSyncStatus)
  await assertSucceeds(
    leadRef.update({
      crmSyncStatus: "SYNCED",
      updatedAt: new Date(Date.now() - 800),
    })
  );

  // Action 3: AI re-enrichment update (matches LeadRepository.updateLeadEnrichment)
  await assertSucceeds(
    leadRef.update({
      scoreTier: "HOT",
      scoreNumeric: 96,
      verificationStatus: "VERIFIED",
      verificationEvidence: "Confirmed multi-year AWS + SOC budget approval.",
      signalCategory: "SOC",
      buyingSignalSummary: "Building global 24/7 MDR and SIEM modernization.",
      decisionMakerName: "Claire Thornton",
      decisionMakerTitle: "SVP Cloud & Security",
      decisionMakerEmail: "c.thornton@abctech.example.com",
      decisionMakerPhone: "+44 20 7946 0123",
      decisionMakerLinkedIn: "linkedin.com/in/claire-thornton",
      estimatedDealValue: "$250K - $400K",
      followUpStatus: "QUALIFIED",
      followUpNote: "Technical scoping call confirmed.",
      crmSyncStatus: "SYNCED",
      updatedAt: new Date(Date.now() - 500),
    })
  );

  // Reject extra @DocumentId `id` field on create
  await assertFails(
    aliceDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("leads")
      .doc("lead_bad_id")
      .set({
        ...validLeadPayload(ALICE_UID, created),
        id: "lead_bad_id",
      })
  );

  // Reject invalid enum value (scoreTier)
  await assertFails(
    leadRef.update({
      scoreTier: "SUPER_HOT",
      updatedAt: new Date(Date.now() - 300),
    })
  );

  // Reject out-of-bounds scoreNumeric (> 100)
  await assertFails(
    leadRef.update({
      scoreNumeric: 150,
      updatedAt: new Date(Date.now() - 300),
    })
  );

  // Reject immutable createdAt overwrite
  await assertFails(
    leadRef.update({
      createdAt: new Date(Date.now() - 200),
      updatedAt: new Date(Date.now() - 200),
    })
  );

  // Owner can delete their own lead
  await assertSucceeds(leadRef.delete());
});

test("Cross-user isolation: Bob cannot read, list, create, update, or delete Alice's data", async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const adminDb = ctx.firestore();
    await adminDb.collection("users").doc(ALICE_UID).set(validConfigPayload(ALICE_UID));
    await adminDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("leads")
      .doc("alice_lead_1")
      .set(validLeadPayload(ALICE_UID));
    await adminDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("syncRuns")
      .doc("alice_run_1")
      .set(validSyncRunPayload(ALICE_UID));
  });

  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();

  await assertFails(bobDb.collection("users").doc(ALICE_UID).get());
  await assertFails(
    bobDb.collection("users").doc(ALICE_UID).update({
      displayName: "Hijacked",
      updatedAt: new Date(Date.now() - 500),
    })
  );
  await assertFails(
    bobDb.collection("users").doc(ALICE_UID).collection("leads").get()
  );
  await assertFails(
    bobDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("leads")
      .doc("alice_lead_1")
      .get()
  );
  await assertFails(
    bobDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("leads")
      .doc("alice_lead_1")
      .update({
        followUpStatus: "DISMISSED",
        followUpNote: "Sabotage",
        updatedAt: new Date(Date.now() - 500),
      })
  );
  await assertFails(
    bobDb
      .collection("users")
      .doc(ALICE_UID)
      .collection("leads")
      .doc("alice_lead_1")
      .delete()
  );
  await assertFails(
    bobDb.collection("users").doc(ALICE_UID).collection("syncRuns").get()
  );
  // Bob cannot spoof userId inside his own path either
  await assertFails(
    bobDb
      .collection("users")
      .doc(BOB_UID)
      .collection("leads")
      .doc("spoof_lead")
      .set(validLeadPayload(ALICE_UID))
  );
});

test("SyncRuns audit log: owner create/list/delete allowed, update strictly immutable", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const runRef = aliceDb
    .collection("users")
    .doc(ALICE_UID)
    .collection("syncRuns")
    .doc("run_001");

  await assertSucceeds(runRef.set(validSyncRunPayload(ALICE_UID)));
  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).collection("syncRuns").get()
  );
  // SyncRuns are immutable audit logs -> update MUST fail
  await assertFails(
    runRef.update({
      leadsDiscovered: 99,
    })
  );
  await assertSucceeds(runRef.delete());
});

test("Social Media support requests: Cloud Modernisation, Cost Optimisation, and IT Requirements succeed", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const created = new Date(Date.now() - 5000);
  const socialLeadRef = aliceDb
    .collection("users")
    .doc(ALICE_UID)
    .collection("leads")
    .doc("social_post_01");

  await assertSucceeds(
    socialLeadRef.set({
      ...validLeadPayload(ALICE_UID, created),
      sourcePlatform: "Social Media",
      signalCategory: "Cost Optimisation",
      sourceReference: "Reddit r/aws — https://www.reddit.com/r/aws/comments/sample",
      decisionMakerName: "u/cloud_ops_lead",
      decisionMakerLinkedIn: "https://www.reddit.com/u/cloud_ops_lead",
    })
  );

  await assertSucceeds(
    socialLeadRef.update({
      signalCategory: "Cloud Modernisation",
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  await assertSucceeds(
    socialLeadRef.update({
      signalCategory: "IT Requirements",
      updatedAt: new Date(Date.now() - 500),
    })
  );
});

