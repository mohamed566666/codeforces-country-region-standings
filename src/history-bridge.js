/*
 * Runs in Codeforces' MAIN world (declared in manifest.json) so it can reuse the
 * site's own facebox, templates and submission-source viewer without being
 * blocked by the page's Content Security Policy.
 *
 * The isolated content script asks this bridge to open submission history via
 * window.postMessage({ __cfcsStandings: "history", ... }).
 */
(function () {
  "use strict";

  if (window.__cfcsHistoryBridgeInstalled) return;
  window.__cfcsHistoryBridgeInstalled = true;

  function $jq() {
    return typeof window.jQuery === "function" ? window.jQuery : null;
  }

  function nativeReady() {
    const $ = $jq();
    return Boolean(
      $ &&
        window.Codeforces &&
        typeof window.Codeforces.facebox === "function" &&
        $(".history-div").length > 0 &&
        $(".source-popup").length > 0
    );
  }

  function csrfToken() {
    const meta = document.querySelector('meta[name="X-Csrf-Token"]');
    if (meta && meta.content) return meta.content;
    const holder = document.querySelector(".csrf-token[data-csrf]");
    return holder ? holder.getAttribute("data-csrf") || "" : "";
  }

  /** POST a form to a Codeforces /data endpoint, attaching the CSRF token ourselves. */
  function postForm(url, payload, onSuccess, onFail) {
    const $ = $jq();
    const token = csrfToken();
    const data = Object.assign({}, payload);
    if (token) data.csrf_token = token;
    return $.ajax({
      type: "POST",
      url: url,
      data: data,
      dataType: "json",
      headers: token ? { "X-Csrf-Token": token } : {}
    }).done(onSuccess).fail(onFail);
  }

  function sourceError(submissionId, message) {
    const $ = $jq();
    if (!nativeReady()) return;
    window.Codeforces.facebox(".source-popup:first");
    const popup = $("#facebox .source-popup").first();
    popup.find(".source-popup-header").text(message);
    popup.find(".source-popup-source").text("");
  }

  function openSource(submissionId, loggedIn) {
    // Logged-in users get Codeforces' exact native source viewer (syntax
    // highlighting, test details, prev/next navigation, copy button, ...).
    if (loggedIn && typeof window.showSubmissionSourceCode === "function") {
      window.showSubmissionSourceCode(submissionId);
      return;
    }

    const $ = $jq();
    if (!nativeReady()) return;

    // Fallback: reuse the native .source-popup template and render the
    // /data/submitSource response ourselves (also gives a clear message when
    // Codeforces requires a login to reveal the source).
    postForm(
      "/data/submitSource",
      { submissionId: submissionId },
      function (data) {
        if (!data || typeof data !== "object") {
          sourceError(submissionId, "Couldn't load source code for submission #" + submissionId + ".");
          return;
        }
        window.Codeforces.facebox(".source-popup:first");
        const popup = $("#facebox .source-popup").first();

        if (data.diagnosticsMessage) {
          popup.prepend(
            $("<div class='source-popup-diagnostics'></div>").text(String(data.diagnosticsMessage))
          );
        }

        const sourcePre = popup.find(".source-popup-source").first();
        if (data.prettifyClass) sourcePre.addClass(String(data.prettifyClass));
        if (data.source) sourcePre.text(String(data.source));
        else if (data.sourceHtml) sourcePre.html(String(data.sourceHtml));
        sourcePre.removeClass("prettyprinted");

        const header = popup.find(".source-popup-header").first();
        header.text("");
        header.append(
          document.createTextNode(
            "By " +
              String(data.partyName || "") +
              ", contest: " +
              String(data.contestName || "") +
              ", problem: " +
              String(data.problemName || "") +
              ", " +
              String(data.verdict || "") +
              ", "
          )
        );
        const href = typeof data.href === "string" && data.href.charAt(0) === "/" ? data.href : "#";
        header.append($("<a title='Direct Link'></a>").attr("href", href).text("#"));
        header.append(document.createTextNode(", "));
        const copy = $("<span id='program-source-text-copy' title='Copy'>Copy</span>");
        header.append(copy);
        if (
          (data.offerChallenge === "true" || data.offerChallenge === true) &&
          typeof data.challengeLink === "string" &&
          data.challengeLink.charAt(0) === "/"
        ) {
          header.append(document.createTextNode(", "));
          header.append(
            $("<a target='_blank' rel='noopener'></a>")
              .attr("href", data.challengeLink)
              .text("hack it!")
          );
        }
        header.append("<hr/>");

        const sourceText = data.source ? String(data.source) : sourcePre.text();
        copy.on("click", function (event) {
          event.preventDefault();
          try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
              navigator.clipboard.writeText(sourceText);
              if (window.Codeforces && typeof window.Codeforces.showMessage === "function") {
                window.Codeforces.showMessage("Copied to clipboard");
              }
            }
          } catch (_) {
            /* ignore clipboard errors */
          }
          return false;
        });

        if (typeof window.prettyPrint === "function") {
          try {
            window.prettyPrint();
          } catch (_) {
            /* ignore highlighting errors */
          }
        }
      },
      function () {
        sourceError(
          submissionId,
          "Source code for submission #" + submissionId + " isn't available. Log in to Codeforces and try again."
        );
      }
    );
  }

  function appendSubmissionLinks($, historyDiv, event, challengeBase) {
    const submissionId = Number(event.submissionId);
    if (!(submissionId > 0)) return;
    historyDiv.append(" &rarr; ");
    historyDiv.append(
      $("<a href='#' class='showSource'></a>")
        .attr("submissionId", String(submissionId))
        .text(String(submissionId))
    );
    if (event.offerChallenge === "true" || event.offerChallenge === true) {
      historyDiv.append(" &rarr; ");
      historyDiv.append(
        $("<a target='_blank' rel='noopener'></a>")
          .attr("href", challengeBase + String(submissionId))
          .text("hack it!")
      );
    }
  }

  /** Problem index ("A", "B", "A1", ...) from a /data/standings event's problem link. */
  function eventProblemIndex(event) {
    const html = String((event && event.problem) || "");
    if (!html) return "";
    try {
      const doc = new DOMParser().parseFromString(html, "text/html");
      const link = doc.querySelector("a[href*='/problem/']");
      if (link) {
        const href = String(link.getAttribute("href") || "");
        const match = /\/problem\/([^/?#]+)/.exec(href);
        if (match) {
          try {
            return decodeURIComponent(match[1]);
          } catch (_) {
            return match[1];
          }
        }
        return String(link.textContent || "").trim();
      }
      return String((doc.body && doc.body.textContent) || "").trim();
    } catch (_) {
      return "";
    }
  }

  /**
   * Render a /data/standings event list the same way Codeforces' native popups do.
   * Returns how many events produced visible content.
   *
   * Codeforces always starts the response with a ROOM event ("00:00:00"); the
   * native problem-history popup skips it, while contestant history shows the
   * room assignment before the submissions.
   */
  function renderHistoryEvents($, historyDiv, events, options) {
    const isProblem = Boolean(options.isProblem);
    const challengeBase = options.challengeBase;
    let shown = 0;

    $.each(events, function (_index, event) {
      if (!event) return;
      const type = String(event.type || "").toUpperCase();

      if (isProblem && type === "ROOM") return;

      shown++;
      historyDiv
        .append(document.createTextNode(String(event.contestTime || "")))
        .append("&nbsp;&nbsp;");

      if (type === "ROOM") {
        if (event.room) {
          historyDiv.append("Participant has been assigned to the ").append(event.room);
        }
      } else {
        if (!isProblem && event.problem) {
          historyDiv.append(event.problem).append("&nbsp;&nbsp;");
        }
        if (type === "PROBLEM_LOCK") {
          historyDiv.append(
            isProblem
              ? "<span class='cfcs-hist-lock'>Problem locked</span>"
              : "<span class='cfcs-hist-lock'>has been locked</span>"
          );
        } else if (type === "CHALLENGE_BY_PARTY") {
          historyDiv
            .append(event.verdict || "")
            .append(" of ")
            .append(event.otherParty || "");
          if (isProblem) historyDiv.append("'s solution");
        } else if (type === "CHALLENGE_FOR_PARTY") {
          historyDiv.append(event.verdict || "").append(" by ").append(event.otherParty || "");
        } else {
          historyDiv.append(event.verdict || "");
        }
        if (type !== "PROBLEM_LOCK") appendSubmissionLinks($, historyDiv, event, challengeBase);
      }
      historyDiv.append("<br/>");
    });

    return shown;
  }

  function openHistory(request, attempt) {
    const $ = $jq();
    if (!nativeReady()) {
      // The page scripts may still be loading; retry briefly, then give up.
      if ((attempt || 0) < 6) {
        window.setTimeout(function () {
          openHistory(request, (attempt || 0) + 1);
        }, 500);
      }
      return;
    }

    const isProblem = request.kind === "problem";
    window.Codeforces.facebox(".history-div");
    $(".history-div .indicator").show();

    // Fetch the participant's full contest history (no internal problemId needed)
    // and, for a problem cell, keep only the events belonging to that problem.
    // Internal problem ids cannot be read reliably from the hidden native table
    // on every Codeforces layout, so we never depend on them.
    postForm(
      "/data/standings",
      { participantId: request.participantId },
      function (response) {
        const historyDiv = $("#facebox .history-div");
        historyDiv.find(".indicator").hide();
        historyDiv.text("");

        if (!Array.isArray(response)) {
          historyDiv.append($("<div></div>").text("No submission history found."));
          return;
        }

        let events = response;
        if (isProblem) {
          const problemIndex = String(request.problemIndex || "").toUpperCase();
          events = response.filter(function (event) {
            if (!event) return false;
            if (String(event.type || "").toUpperCase() === "ROOM") return false;
            return eventProblemIndex(event).toUpperCase() === problemIndex;
          });
        }

        const challengeBase = "/contest/" + encodeURIComponent(request.contestId) + "/challenge/";
        const shown = renderHistoryEvents($, historyDiv, events, {
          isProblem: isProblem,
          challengeBase: challengeBase
        });

        if (!shown) {
          historyDiv.append(
            $("<div></div>").text(isProblem ? "No submissions for this problem." : "No submissions found.")
          );
        }

        historyDiv.find(".showSource").on("click", function (event) {
          event.preventDefault();
          openSource(String($(this).attr("submissionId") || ""), Boolean(request.loggedIn));
          return false;
        });
      },
      function () {
        const historyDiv = $("#facebox .history-div");
        historyDiv.find(".indicator").hide();
        historyDiv.text("");
        historyDiv.append(
          $("<div></div>").text("Couldn't load submission history. Check your connection and try again.")
        );
      }
    );
  }

  window.addEventListener("message", function (event) {
    if (event.source !== window || !event.data || event.data.__cfcsStandings !== "history") return;
    const data = event.data;
    if (!/^\d+$/.test(String(data.participantId || ""))) return;
    if (!/^\d+$/.test(String(data.contestId || ""))) return;
    if (data.kind === "problem") {
      const problemIndex = String(data.problemIndex || "").trim();
      if (!/^[A-Za-z0-9]+$/.test(problemIndex)) return;
      openHistory({
        kind: "problem",
        participantId: String(data.participantId),
        problemIndex: problemIndex,
        contestId: String(data.contestId),
        loggedIn: Boolean(data.loggedIn)
      });
    } else {
      openHistory({
        kind: "contestant",
        participantId: String(data.participantId),
        problemIndex: "",
        contestId: String(data.contestId),
        loggedIn: Boolean(data.loggedIn)
      });
    }
  });
})();
