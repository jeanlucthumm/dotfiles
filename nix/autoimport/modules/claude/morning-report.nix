# Morning news report: every day at 07:20, so it's there by 07:30. The script
# fetches the news, has headless Claude runs write it up, and files the note in
# the vault. It does nothing when the day already has a report.
#
# Only the schedule lives here. The code is a prototype in ~/prototypes/news-feed
# (see its README) and is still changing; it moves here once it settles. What the
# report covers is set by notes in the vault, so tuning it needs no deploy.
#
# Manual run: ~/prototypes/news-feed/morning-report [--dry-run].
# Logs: journalctl --user -u 'morning-report*', transcripts in the prototype's data/logs.
_: {
  flake.modules.nixos.homeServer = {
    home-manager.users.jeanluc = {pkgs, ...}: let
      dir = "%h/prototypes/news-feed";
    in {
      systemd.user.services.morning-report = {
        Unit.Description = "Morning news report (headless Claude)";
        Service = {
          Type = "oneshot";
          # The catch-up run at boot can beat the network, and a user unit can't wait for
          # network-online.target. Without this it would file an empty report for the day.
          # It tries for 20 minutes, because after a power cut the router can take longer
          # than the server, and nothing retries a failed run until the next morning.
          ExecStartPre = "${pkgs.curl}/bin/curl -sS -o /dev/null --connect-timeout 5 --retry 120 --retry-delay 10 --retry-max-time 1200 --retry-all-errors https://api.anthropic.com";
          ExecStart = "${pkgs.bash}/bin/bash ${dir}/morning-report";
          TimeoutStartSec = "25min"; # for each of the two
        };
      };

      # Techmeme's feed only holds about 8 hours of its stories, so code saves them for the next
      # report. No model runs.
      systemd.user.services.morning-report-gather = {
        Unit.Description = "Save news feeds too short to last until the morning report";
        Service = {
          Type = "oneshot";
          ExecStart = "${pkgs.bash}/bin/bash ${dir}/run ${dir}/news.py gather";
          TimeoutStartSec = "5min";
        };
      };

      systemd.user.timers.morning-report-gather = {
        Unit.Description = "Save short news feeds every 4 hours";
        # Not at 07:20: the report fetches the same feeds itself then.
        Timer.OnCalendar = "*-*-* 03,11,15,19,23:20:00";
        Install.WantedBy = ["timers.target"];
      };

      systemd.user.timers.morning-report = {
        Unit.Description = "Morning news report at 07:20";
        Timer = {
          OnCalendar = "*-*-* 07:20:00";
          # A run missed while the server was down happens at boot.
          Persistent = true;
        };
        Install.WantedBy = ["timers.target"];
      };
    };
  };
}
