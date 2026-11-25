// Game Workshop Build Supervisor
// Holds a Windows Job Object with JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE. The desktop host assigns the
// build worker process to this job before the worker is allowed to start any work, so every
// descendant (Claude Agent SDK subprocess, esbuild, Blender) is contained. Ending this process in
// Task Manager closes the job handle and Windows terminates the whole tree.
//
// Protocol (stdin/stdout, one command per line):
//   assign <pid>   -> "assigned <pid>" | "assign-failed <pid> <win32error>"
//   check <pid>    -> "injob <pid> true|false"
//   kill           -> "killed"
//   ping           -> "pong"
// The process exits when stdin closes or when the parent process (--parent <pid>) exits.
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Reflection;
using System.Threading;

[assembly: AssemblyTitle("Game Workshop Build Supervisor")]
[assembly: AssemblyProduct("Game Workshop")]
[assembly: AssemblyDescription("Game Workshop Build Supervisor")]
[assembly: AssemblyVersion("0.1.0.0")]

static class BuildSupervisor
{
    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_BASIC_LIMIT_INFORMATION
    {
        public long PerProcessUserTimeLimit;
        public long PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize;
        public UIntPtr MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass;
        public uint SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct IO_COUNTERS
    {
        public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount;
        public ulong ReadTransferCount, WriteTransferCount, OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
        public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit;
        public UIntPtr JobMemoryLimit;
        public UIntPtr PeakProcessMemoryUsed;
        public UIntPtr PeakJobMemoryUsed;
    }

    const int JobObjectExtendedLimitInformation = 9;
    const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;
    const uint JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION = 0x400;
    const uint PROCESS_SET_QUOTA = 0x0100;
    const uint PROCESS_TERMINATE = 0x0001;
    const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetInformationJobObject(IntPtr hJob, int infoClass, ref JOBOBJECT_EXTENDED_LIMIT_INFORMATION info, uint cbInfo);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool TerminateJobObject(IntPtr hJob, uint exitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr OpenProcess(uint access, bool inherit, int pid);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool IsProcessInJob(IntPtr hProcess, IntPtr hJob, out bool result);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr h);

    static IntPtr job;
    static readonly object writeLock = new object();

    static void Say(string line)
    {
        lock (writeLock)
        {
            Console.Out.WriteLine(line);
            Console.Out.Flush();
        }
    }

    static int Main(string[] args)
    {
        int parentPid = 0;
        for (int i = 0; i < args.Length - 1; i++)
        {
            if (args[i] == "--parent") int.TryParse(args[i + 1], out parentPid);
        }

        job = CreateJobObject(IntPtr.Zero, null);
        if (job == IntPtr.Zero)
        {
            Say("fatal create-job " + Marshal.GetLastWin32Error());
            return 2;
        }
        var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION;
        if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, ref info, (uint)Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION))))
        {
            Say("fatal set-job " + Marshal.GetLastWin32Error());
            return 3;
        }

        if (parentPid > 0)
        {
            var watcher = new Thread(delegate ()
            {
                try
                {
                    var parent = Process.GetProcessById(parentPid);
                    parent.WaitForExit();
                }
                catch (Exception) { }
                Environment.Exit(0); // job handle closes -> tree is killed
            });
            watcher.IsBackground = true;
            watcher.Start();
        }

        Say("ready " + Process.GetCurrentProcess().Id);
        string line;
        while ((line = Console.In.ReadLine()) != null)
        {
            line = line.Trim();
            if (line.Length == 0) continue;
            string[] parts = line.Split(' ');
            string cmd = parts[0];
            if (cmd == "ping") { Say("pong"); continue; }
            if (cmd == "kill")
            {
                TerminateJobObject(job, 1);
                Say("killed");
                continue;
            }
            if ((cmd == "assign" || cmd == "check") && parts.Length > 1)
            {
                int pid;
                if (!int.TryParse(parts[1], out pid)) { Say("error bad-pid"); continue; }
                IntPtr h = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
                if (h == IntPtr.Zero) { Say((cmd == "assign" ? "assign-failed " : "check-failed ") + pid + " " + Marshal.GetLastWin32Error()); continue; }
                try
                {
                    if (cmd == "assign")
                    {
                        if (!AssignProcessToJobObject(job, h)) { Say("assign-failed " + pid + " " + Marshal.GetLastWin32Error()); continue; }
                        bool inJob;
                        if (!IsProcessInJob(h, job, out inJob) || !inJob) { Say("assign-failed " + pid + " not-in-job"); continue; }
                        Say("assigned " + pid);
                    }
                    else
                    {
                        bool inJob;
                        IsProcessInJob(h, job, out inJob);
                        Say("injob " + pid + " " + (inJob ? "true" : "false"));
                    }
                }
                finally { CloseHandle(h); }
                continue;
            }
            Say("error unknown-command");
        }
        return 0;
    }
}
