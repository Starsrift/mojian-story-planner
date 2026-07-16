import { CliError, EXIT_CODES } from "./errors.mjs";

const COMMAND_FLAGS = Object.freeze({
  install: [],
  start: [],
  stop: [],
  restart: [],
  status: ["--json"],
  logs: ["--follow", "--stderr"],
  update: [],
  uninstall: ["--purge"],
  help: [],
  version: [],
});

const FLAG_OPTIONS = Object.freeze({
  "--json": "json",
  "--follow": "follow",
  "--stderr": "stderr",
  "--purge": "purge",
});

export const HELP_TEXT = `墨笺源码版命令行工具

用法：
  mojian install                 安装源码版
  mojian start                   启动应用
  mojian stop                    停止应用
  mojian restart                 重启应用
  mojian status [--json]         查看运行状态
  mojian logs [--follow] [--stderr]
                                 查看日志
  mojian update                  更新源码版
  mojian uninstall [--purge]     卸载源码版
  mojian help                    显示帮助
  mojian version                 显示版本
`;

export function parseArgs(argv) {
  const [command = "help", ...flags] = argv;

  if (!Object.hasOwn(COMMAND_FLAGS, command)) {
    throw new CliError(`未知命令：${command}`, EXIT_CODES.USAGE);
  }

  const allowedFlags = COMMAND_FLAGS[command];

  const options = { json: false, follow: false, stderr: false, purge: false };
  for (const flag of flags) {
    if (!allowedFlags.includes(flag)) {
      throw new CliError(
        `命令 mojian ${command} 不支持选项：${flag}`,
        EXIT_CODES.USAGE,
      );
    }
    options[FLAG_OPTIONS[flag]] = true;
  }

  return { command, options };
}
