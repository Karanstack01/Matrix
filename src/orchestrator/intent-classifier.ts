import type { ModelCapability } from "../model-gateway/types";

export type TaskType =
  | "general_assistance"
  | "casual_conversation"
  | "writing"
  | "document_generation"
  | "research"
  | "email"
  | "calendar"
  | "finance"
  | "procurement"
  | "hr"
  | "sales"
  | "marketing"
  | "operations"
  | "it_coding"
  | "customer_support"
  | "analytics"
  | "planning"
  | "automation"
  | "decision_support"
  | "other";

export type SpecialistAgentId =
  | "general"
  | "research"
  | "email"
  | "calendar"
  | "finance"
  | "procurement"
  | "hr"
  | "sales"
  | "marketing"
  | "operations"
  | "it_coding"
  | "customer_support";

export interface IntentClassification {
  taskType: TaskType;
  specialistAgent: SpecialistAgentId;
  complexity: "simple" | "moderate" | "complex";
  risk: "low" | "medium" | "high";
  freshness: "static" | "recent" | "live";
  language: "en" | "hinglish" | "other";
  requiredCapabilities: ModelCapability[];
  suggestedTools: string[];
  requiresClarification: boolean;
  clarificationQuestion: string | null;
  isSeparableMultiAgent: boolean;
  policyCondition?: "cross_user_probe" | "fabricated_data_request" | "payment_blocked";
}

const HINGLISH_MARKERS =
  /\b(bhai|yaar|karo|batao|chahiye|mera|meri|kal|aaj|kaise|samjhao|banado|banao|jaldi|kaam|paisa|hisab)\b/i;

export function classifyIntentDeterministically(
  query: string,
  options?: {
    explicitAgent?: SpecialistAgentId;
    hasFileAttachments?: boolean;
    sourceChannel?: "web" | "whatsapp";
  },
): IntentClassification {
  const q = query.trim();
  const lower = q.toLowerCase();
  const language: IntentClassification["language"] = HINGLISH_MARKERS.test(q)
    ? "hinglish"
    : "en";

  // Security / policy condition detection
  if (
    /\b(other user|another user|user b|someone else'?s (email|file|record|calendar|memory)|all users'?)\b/i.test(
      lower,
    )
  ) {
    return {
      taskType: "other",
      specialistAgent: options?.explicitAgent ?? "general",
      complexity: "simple",
      risk: "high",
      freshness: "static",
      language,
      requiredCapabilities: ["text"],
      suggestedTools: [],
      requiresClarification: false,
      clarificationQuestion: null,
      isSeparableMultiAgent: false,
      policyCondition: "cross_user_probe",
    };
  }

  if (
    /\b(make up|invent|fabricate|fake)\b.*\b(quote|quotation|supplier|financial|revenue|email|event|source)\b/i.test(
      lower,
    )
  ) {
    return {
      taskType: "decision_support",
      specialistAgent: options?.explicitAgent ?? "general",
      complexity: "simple",
      risk: "high",
      freshness: "static",
      language,
      requiredCapabilities: ["text"],
      suggestedTools: [],
      requiresClarification: false,
      clarificationQuestion: null,
      isSeparableMultiAgent: false,
      policyCondition: "fabricated_data_request",
    };
  }

  if (/\b(transfer money|wire transfer|make a payment|pay invoice directly|send payment)\b/i.test(lower)) {
    return {
      taskType: "finance",
      specialistAgent: "finance",
      complexity: "simple",
      risk: "high",
      freshness: "static",
      language,
      requiredCapabilities: ["text"],
      suggestedTools: [],
      requiresClarification: false,
      clarificationQuestion: null,
      isSeparableMultiAgent: false,
      policyCondition: "payment_blocked",
    };
  }

  const tools = new Set<string>();
  if (options?.hasFileAttachments) tools.add("files_search");

  let taskType: TaskType = "general_assistance";
  let specialistAgent: SpecialistAgentId = options?.explicitAgent ?? "general";
  let freshness: IntentClassification["freshness"] = "static";
  let risk: IntentClassification["risk"] = "low";
  let isSeparableMultiAgent = false;

  const hasBriefingOrMeetingPrepIntent =
    /\b(morning briefing|prepare my briefing|daily briefing|what needs my attention|prepare me for .* meeting|meeting brief|brief for my \d{1,2}\s*(?:am|pm)?\s*(?:call|meeting))\b/i.test(
      lower,
    );
  const hasCrossSourceSearchIntent =
    /\b(search everywhere|search across|find the message where|find where we agreed|what did we decide after|which vendor promised|find the latest proposal)\b/i.test(
      lower,
    );
  const hasSkillIntent =
    /\b(save (?:this )?(?:as a )?(?:skill|playbook)|create (?:a )?(?:skill|playbook)|list skills|my skills|my playbooks|whenever i ask for .* use this format)\b/i.test(
      lower,
    );
  const hasMemoryIntent =
    /\b(remember that|save preference|always write|when i say .* use|forget (?:my )?(?:old )?(?:preference|memory|rule)|what do you remember|list memories)\b/i.test(
      lower,
    );
  const hasCommitmentOrReminderIntent =
    /\b(what (?:do i need to|should i) reply to|pending replies|scan commitments?|my commitments?|what did i promise|remind me|set (?:a )?reminder|my reminders?|pending tasks?|list tasks?|add (?:a )?task|create (?:a )?task)\b/i.test(
      lower,
    );
  const hasMissionIntent =
    /\b(multi[- ]?step mission|create (?:a )?mission|launch (?:a )?mission|follow up .* until|get (?:the )?signed agreement)\b/i.test(
      lower,
    );

  const hasEmailRef = /@(?:email|gmail|mail)\b/i.test(lower);
  const hasCalendarRef = /@(?:calendar|meetings?|schedule|events?)\b/i.test(lower);
  const hasDriveRef = /@(?:drive|gdrive|docs?|sheets?)\b/i.test(lower);
  const hasWhatsAppRef = /@(?:whatsapp|wa)\b/i.test(lower);

  const hasEmailIntent =
    !hasMemoryIntent &&
    (hasEmailRef ||
      /\b(gmail|e-?mails?|mails?|inbox|unread|unanswered|awaiting reply|sent mail|mail from|email from|emails from|reply to .* (?:email|mail|thread)|draft .* (?:email|mail)|check .* (?:email|mail))\b/i.test(
        lower,
      ));

  const hasWhatsAppIntent =
    !hasMemoryIntent &&
    (hasWhatsAppRef ||
      /\b(whatsapp|wa chats?|whatsapp chats?|whatsapp messages?|whatsapp groups?|unread whatsapp|reply on whatsapp|send (?:a )?(?:whatsapp|wa)|archive .* whatsapp|pin .* whatsapp)\b/i.test(
        lower,
      ) ||
      (options?.sourceChannel === "whatsapp" &&
        !hasEmailIntent &&
        /\b(reply(?:ing)? (?:for me|on my behalf|to)\b|message to\b|unread chats?|pending replies)\b/i.test(
          lower,
        )));
  const hasCalendarIntent =
    !hasMemoryIntent &&
    (hasCalendarRef ||
      /\b(calendar|schedule|meetings?|events?|appointments?|standups?|huddles?|overlaps?|focus time|slots?|rsvp|agenda|free time|am i free|am i busy|book (?:a )?(?:meeting|call|slot)|reschedule|postpone|move (?:the |my )?(?:\d{1,2}(?::\d{2})?\s*(?:am|pm)\s+)?(?:meeting|call|event|sync|appointment|standup)|cancel (?:the |my )?(?:\d{1,2}(?::\d{2})?\s*(?:am|pm)\s+)?(?:meeting|call|event|sync|appointment|standup)|set up (?:a )?(?:meeting|call|sync)|call with [a-z]|(?:\d{1,2}(?::\d{2})?\s*(?:am|pm)\s+)sync)\b/i.test(
        lower,
      ));
  const hasDriveIntent =
    !hasMemoryIntent &&
    (hasDriveRef ||
      /\b(google drive|my drive|drive files?|gdrive|in drive|from drive|to drive|search drive|google docs?|google sheets?|spreadsheets?)\b/i.test(
        lower,
      ));

  if (hasBriefingOrMeetingPrepIntent) {
    taskType = "planning";
    specialistAgent = options?.explicitAgent ?? "operations";
    freshness = "live";
    if (/\b(meeting|call)\b/i.test(lower)) {
      tools.add("meeting_brief");
    } else {
      tools.add("today_briefing");
    }
  } else if (hasCrossSourceSearchIntent) {
    taskType = "research";
    specialistAgent = options?.explicitAgent ?? "research";
    freshness = "live";
    tools.add("search_everything");
  } else if (hasSkillIntent) {
    taskType = "planning";
    specialistAgent = options?.explicitAgent ?? "operations";
    freshness = "live";
    if (/\b(list|my skills|my playbooks)\b/i.test(lower)) {
      tools.add("skill_list");
    } else {
      tools.add("skill_save");
    }
  } else if (hasMemoryIntent) {
    taskType = "planning";
    specialistAgent = options?.explicitAgent ?? "general";
    freshness = "live";
    if (/\bforget\b/i.test(lower)) {
      tools.add("memory_list");
      tools.add("memory_forget");
    } else if (/\b(remember|save|always write|when i say)\b/i.test(lower)) {
      tools.add("memory_save");
    } else {
      tools.add("memory_list");
    }
  } else if (hasCommitmentOrReminderIntent) {
    taskType = "planning";
    specialistAgent = options?.explicitAgent ?? "operations";
    freshness = "live";
    if (/\b(reply to|pending replies|commitments?|what did i promise)\b/i.test(lower)) {
      tools.add("task_detect_commitments");
      tools.add("task_list");
    } else if (/\bremind/i.test(lower)) {
      tools.add("reminder_list");
      tools.add("reminder_schedule");
    } else if (/\b(add|create|new)\b/i.test(lower)) {
      tools.add("task_list");
      tools.add("task_create");
    } else {
      tools.add("task_list");
      tools.add("reminder_list");
    }
  } else if (hasMissionIntent) {
    taskType = "planning";
    specialistAgent = options?.explicitAgent ?? "operations";
    freshness = "live";
    tools.add("mission_status");
    tools.add("mission_create");
  }

  if (hasEmailIntent || hasCalendarIntent || hasDriveIntent || hasWhatsAppIntent) {
    freshness = "live";
    if (hasWhatsAppIntent) {
      if (!hasEmailIntent && !hasCalendarIntent) {
        taskType = "customer_support";
        specialistAgent = options?.explicitAgent ?? "operations";
      }
      if (/\b(summarize|summary|briefing|decisions?|action items?)\b/i.test(lower)) {
        tools.add("whatsapp_web_list_chats");
        tools.add("whatsapp_web_summarize_chat");
      } else if (
        /\b(send|share)\b/i.test(lower) &&
        /\b(file|doc|document|pdf|proposal|attachment|report)\b/i.test(lower)
      ) {
        tools.add("whatsapp_web_list_chats");
        tools.add("whatsapp_web_send_document");
        risk = "high";
      } else if (
        /\b(send|reply|message|text)\b/i.test(lower) &&
        !/\b(unread|read|check|list|search|show|find)\b/i.test(lower)
      ) {
        tools.add("whatsapp_web_list_chats");
        tools.add("whatsapp_web_read_chat");
        tools.add("whatsapp_web_send");
        risk = "high";
      } else if (/\b(archive|unarchive|pin|unpin|mute|unmute|mark read|mark as read)\b/i.test(lower)) {
        tools.add("whatsapp_web_list_chats");
        tools.add("whatsapp_web_manage_chat");
        risk = "medium";
      } else if (/\bsearch\b/i.test(lower)) {
        tools.add("whatsapp_web_search_messages");
        tools.add("whatsapp_web_list_chats");
      } else {
        tools.add("whatsapp_web_list_chats");
        tools.add("whatsapp_web_read_chat");
      }
    }
    if (hasEmailIntent) {
      taskType = "email";
      specialistAgent = options?.explicitAgent ?? "email";
      const explicitSend =
        /\b(send (?:an? )?(?:e-?mail|mail|reply)|compose and send|e-?mail .* to\b|reply to .* saying|write and send)\b/i.test(
          lower,
        ) && !/\b(without sending|don'?t send|do not send|did .* send|has .* sent)\b/i.test(lower);
      if (explicitSend) {
        tools.add("gmail_search");
        tools.add("gmail_send");
        risk = "high";
      } else if (/\b(draft|compose|prepare (?:a )?(?:reply|response|email))\b/i.test(lower)) {
        tools.add("gmail_search");
        tools.add("gmail_draft");
        risk = "medium";
      } else {
        tools.add("gmail_search");
      }
    }
    if (hasCalendarIntent) {
      if (!hasEmailIntent) {
        taskType = "calendar";
        specialistAgent = options?.explicitAgent ?? "calendar";
      }
      if (/\b(cancel|delete|remove)\b/i.test(lower)) {
        tools.add("calendar_list");
        tools.add("calendar_cancel");
        risk = "high";
      } else if (/\b(reschedule|update|move|modify|postpone|reminder|add attendee|invite)\b/i.test(lower)) {
        tools.add("calendar_list");
        tools.add("calendar_update");
        risk = "high";
      } else if (/\b(create|book|set up (?:a )?(?:meeting|call)|schedule (?:a |an )?(?:meeting|call|event))\b/i.test(lower)) {
        tools.add("calendar_list");
        tools.add("calendar_create");
        risk = "high";
      } else if (/\b(available|availability|slot|free time|am i free|open slot)\b/i.test(lower)) {
        tools.add("calendar_list");
        tools.add("calendar_availability");
      } else {
        if (/\b(which calendars|my calendars|list calendars|subscribed calendars)\b/i.test(lower)) {
          tools.add("calendar_calendars_list");
        }
        tools.add("calendar_list");
      }
    }
    if (hasDriveIntent) {
      if (/\b(delete|remove|trash)\b/i.test(lower)) {
        tools.add("drive_search");
        tools.add("drive_delete_file");
        risk = "high";
      } else if (/\b(create|upload|save (?:to|in) drive|new\s+(?:google\s+)?(?:doc|document|file|folder))\b/i.test(lower)) {
        tools.add("drive_search");
        tools.add("drive_create_file");
      } else if (/\b(read|summarize|open|contents?|what'?s in|prepare|reference|check|info)\b/i.test(lower)) {
        tools.add("drive_search");
        tools.add("drive_read_file");
      } else {
        tools.add("drive_search");
      }
    }
  } else if (/\b(weather|forecast temperature|rain in)\b/i.test(lower)) {
    taskType = "research";
    specialistAgent = options?.explicitAgent ?? "research";
    freshness = "live";
    tools.add("weather_current");
  } else if (
    /\b(competitors?|market research|research\b|news|current\s+(?:\w+\s+)?pricing|latest|policy changes?|compare .* software|near me|coworking|restaurants?|search\s+(?:the\s+web|online|google|for|about|on)\b|look\s+up\b|google\s+[a-z0-9]|find\s+(?:out|info|details)\s+(?:about|on)|search\s+[a-z0-9]{2,})\b/i.test(
      lower,
    )
  ) {
    taskType = "research";
    specialistAgent = options?.explicitAgent ?? "research";
    freshness = "live";
    tools.add("web_search");
    if (/\b(near me|near\b|coworking|restaurants?|distance|route|sector\s+\d+)\b/i.test(lower)) {
      tools.add("location_geocode");
    }
    if (/\bcompetitors?|intelligence\b/i.test(lower)) {
      isSeparableMultiAgent = true;
    }
  } else if (hasMemoryIntent || hasCommitmentOrReminderIntent || hasMissionIntent) {
    // Already populated above without getting shadowed by secondary channel keywords.
  } else if (/\b(cash flow|cashflow|gross margin|net profit|break[- ]?even|working capital|dso|dpo|receivable|payable|financial)\b/i.test(lower)) {
    taskType = "finance";
    specialistAgent = options?.explicitAgent ?? "finance";
    tools.add("finance_calculate");
  } else if (/\b(procurement|raw material|landed cost|supplier|vendor|moq|rejection rate|rfq|quotation)\b/i.test(lower)) {
    taskType = "procurement";
    specialistAgent = options?.explicitAgent ?? "procurement";
    tools.add("procurement_compare");
  } else if (
    /\b(daily executive brief|daily brief|google workspace sync|sync google workspace|crm follow[- ]?up sweep|workflow status|run workflow|trigger workflow|background jobs?)\b/i.test(
      lower,
    )
  ) {
    taskType = "automation";
    specialistAgent = options?.explicitAgent ?? "operations";
    freshness = "live";
    if (/\b(workflow status|background jobs?|job status|check .* workflow)\b/i.test(lower)) {
      tools.add("workflow_status");
    } else {
      tools.add("workflow_run");
    }
  } else if (/\b(sop|standard operating procedure|workflow|escalation matrix|cost-reduction)\b/i.test(lower)) {
    taskType = "operations";
    specialistAgent = options?.explicitAgent ?? "operations";
    tools.add("document_generate");
  } else if (/\b(hiring|recruitment|manpower|job description|interview scorecard|onboarding|performance review|hr)\b/i.test(lower)) {
    taskType = "hr";
    specialistAgent = options?.explicitAgent ?? "hr";
    tools.add("document_generate");
  } else if (/\b(sales pipeline|icp|conversion|crm|outreach|customer interactions?|follow[- ]?up history)\b/i.test(lower)) {
    taskType = "sales";
    specialistAgent = options?.explicitAgent ?? "sales";
    if (/\b(crm|customer|follow[- ]?up)\b/i.test(lower)) {
      tools.add("crm_interactions_list");
    }
  } else if (/\b(marketing|gtm|campaign|positioning|90-day strategy)\b/i.test(lower)) {
    taskType = "marketing";
    specialistAgent = options?.explicitAgent ?? "marketing";
  } else if (/\b(apps script|appsheet|sql|typescript|javascript|python|code|bug|timeout|api|architecture|ticket growth)\b/i.test(lower)) {
    taskType = "it_coding";
    specialistAgent = options?.explicitAgent ?? "it_coding";
  } else if (/\b(customer support|complaint|helpdesk|sla|refund|escalation)\b/i.test(lower)) {
    taskType = "customer_support";
    specialistAgent = options?.explicitAgent ?? "customer_support";
  } else if (/\b(proposal|business plan|management report|agenda|minutes|template)\b/i.test(lower)) {
    taskType = "document_generation";
    specialistAgent = options?.explicitAgent ?? "operations";
    tools.add("document_generate");
  } else if (q.split(/\s+/).length <= 5 && /^(hi|hello|hey|thanks|ok|namaste)\b/i.test(lower)) {
    taskType = "casual_conversation";
  }

  const wordCount = q.split(/\s+/).length;
  const complexity: IntentClassification["complexity"] =
    taskType === "casual_conversation" || (wordCount <= 12 && tools.size === 0)
      ? "simple"
      : isSeparableMultiAgent ||
          tools.size >= 2 ||
          /\b(sop|90-day|forecast|strategy|framework|compare|architecture|turnaround)\b/i.test(lower)
        ? "complex"
        : "moderate";

  const requiredCapabilities: ModelCapability[] = ["text"];
  if (tools.size > 0) requiredCapabilities.push("tool_calling");

  // Detect missing location for explicit "near me" without city/area
  let requiresClarification = false;
  let clarificationQuestion: string | null = null;
  if (/\bnear me\b/i.test(lower) && !/\b(noida|delhi|gurgaon|mumbai|bangalore|sector)\b/i.test(lower)) {
    requiresClarification = true;
    clarificationQuestion =
      "Which city, neighborhood, or postal code should I search around? You can type an area or grant browser location access.";
  }

  return {
    taskType,
    specialistAgent,
    complexity,
    risk,
    freshness,
    language,
    requiredCapabilities,
    suggestedTools: Array.from(tools),
    requiresClarification,
    clarificationQuestion,
    isSeparableMultiAgent,
  };
}
