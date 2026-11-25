// Game Workshop Speech helper: offline Windows text-to-speech (System.Speech / SAPI voices) and a
// fallback offline recognizer. Long-lived; one tab-separated command per line on stdin.
//   voices                                   -> "voices\t<name>|<name>|..."
//   speak\t<id>\t<voice>\t<rate>\t<b64text>\t<outWav>  -> "done\t<id>" | "error\t<id>\t<msg>"
//   recognize\t<id>\t<wavPath>               -> "text\t<id>\t<b64text>\t<confidence>" | "error\t<id>\t<msg>"
using System;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Speech.AudioFormat;
using System.Speech.Recognition;
using System.Speech.Synthesis;
using System.Text;

[assembly: AssemblyTitle("Game Workshop Speech")]
[assembly: AssemblyProduct("Game Workshop")]
[assembly: AssemblyVersion("0.1.0.0")]

static class SpeechHelper
{
    static void Say(string s) { Console.Out.WriteLine(s); Console.Out.Flush(); }

    static string Clean(string s) { return s.Replace("\t", " ").Replace("\r", " ").Replace("\n", " "); }

    static int Main(string[] args)
    {
        Console.InputEncoding = Encoding.UTF8;
        Console.OutputEncoding = Encoding.UTF8;
        Say("ready");
        string line;
        while ((line = Console.In.ReadLine()) != null)
        {
            string[] p = line.Split('\t');
            try
            {
                if (p[0] == "voices")
                {
                    using (var synth = new SpeechSynthesizer())
                    {
                        var names = new StringBuilder();
                        foreach (var v in synth.GetInstalledVoices())
                        {
                            if (!v.Enabled) continue;
                            if (names.Length > 0) names.Append('|');
                            names.Append(Clean(v.VoiceInfo.Name));
                        }
                        Say("voices\t" + names);
                    }
                }
                else if (p[0] == "speak" && p.Length >= 6)
                {
                    string id = p[1];
                    try
                    {
                        string text = Encoding.UTF8.GetString(Convert.FromBase64String(p[4]));
                        using (var synth = new SpeechSynthesizer())
                        {
                            if (p[2].Length > 0)
                            {
                                try { synth.SelectVoice(p[2]); } catch (Exception) { }
                            }
                            int rate;
                            if (int.TryParse(p[3], NumberStyles.Integer, CultureInfo.InvariantCulture, out rate))
                                synth.Rate = Math.Max(-10, Math.Min(10, rate));
                            var fmt = new SpeechAudioFormatInfo(22050, AudioBitsPerSample.Sixteen, AudioChannel.Mono);
                            synth.SetOutputToWaveFile(p[5], fmt);
                            synth.Speak(text);
                            synth.SetOutputToNull();
                        }
                        Say("done\t" + id);
                    }
                    catch (Exception e) { Say("error\t" + id + "\t" + Clean(e.Message)); }
                }
                else if (p[0] == "recognize" && p.Length >= 3)
                {
                    string id = p[1];
                    try
                    {
                        using (var rec = new SpeechRecognitionEngine(new CultureInfo("en-US")))
                        {
                            rec.LoadGrammar(new DictationGrammar());
                            rec.SetInputToWaveFile(p[2]);
                            var sb = new StringBuilder();
                            float conf = 0; int n = 0;
                            RecognitionResult r;
                            while ((r = rec.Recognize()) != null)
                            {
                                if (sb.Length > 0) sb.Append(' ');
                                sb.Append(r.Text);
                                conf += r.Confidence; n++;
                            }
                            string text = sb.ToString();
                            Say("text\t" + id + "\t" + Convert.ToBase64String(Encoding.UTF8.GetBytes(text)) + "\t" + (n > 0 ? (conf / n) : 0).ToString(CultureInfo.InvariantCulture));
                        }
                    }
                    catch (Exception e) { Say("error\t" + id + "\t" + Clean(e.Message)); }
                }
                else
                {
                    Say("error\t-\tunknown-command");
                }
            }
            catch (Exception e) { Say("error\t-\t" + Clean(e.Message)); }
        }
        return 0;
    }
}
