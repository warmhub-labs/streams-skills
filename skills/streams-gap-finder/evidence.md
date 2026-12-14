# What has been tested

As of 14 December 2026. Two tests hid works from a saved topic and counted how many each kind of search found. Later, this skill was run once in full and three times in a short form. All of it used one person's library and Claude Opus 5.5.

| Step | Evidence |
|---|---|
| One plain search, about 40 calls | **Tested, but not as this skill does it.** The tested search kept no pool, had no second look and no `chase` over every held paper. It listed 10 to 12 of 42 hidden papers. Three pooled searches listed 12 and a multi-agent research skill 11, for about 3 and 10 times the tokens. A citation-based method listed 8. No difference was clear. |
| Keeping every result | **Suggested by the test, not tested.** One plain search returned 17 to 21 of the 42, so a perfect second look could have added 7 to 9. Three plain searches together returned 27 and the multi-agent skill 32. This skill's own pool hasn't been measured. |
| A second look at the whole pool | **Not tested.** The closest thing tried, a fresh judge over a citation-only pool, said yes to 13 of the 15 hidden papers in it. It also said yes to about 200 works for each group, so that shows little about how well it chooses. |
| Recent work kept separate | **Not tested.** The agents' tools returned 14 of the 16 papers from the latest four months, and the agents listed 3. The cause isn't known. |
| Describing the subject from the held works | **Not tested.** The topic's description was narrower than its contents, which lowered every design's result. |
| Asking both similar-paper pools | **Not tested as a pair.** In three lookups, the default pool returned almost only papers from the latest months, and the all-years pool returned nothing after 13 August 2026. |
| Repositories, articles, posts | **Unsolved.** Every design listed 3 to 5 of 26. The three short runs, on a topic of posts, pages and repositories, found none of the five works each had hidden. |
| The steps as a whole | **Run once, on one topic, with version 0.1.0.** All six search steps could be followed, in about an hour. It returned none of the five hidden works: three were X posts, which it can't search, and two were repositories. Of the 16 works left visible, the searches returned one. It judged 395 works worth a look and 246 unsure, so the shortlist was added afterwards. The run used 14.7 million tokens in all, of which 13.2 million were cache reads. |
| Short runs | **Three, on one topic of 22 works with no papers: two with version 0.4.0 and one with 0.5.0.** Each made 12 or 13 searches and capped works found through links at 60. They took 11 to 14 minutes of working time and 3.3 to 4.1 million tokens, most of them cache reads. Each offered six works, none of them already saved. No search returned any of the 22 works already in the topic, hidden or not. The judge said yes to 65% to 78% of the works, so the shortlist of 30 did the choosing: 17 of the 18 offered came from it. Semantic Scholar refused nine of the ten word searches. Version 0.5.1 has small changes made after the last of these runs. |
| Remembering finds between runs | **Worked twice.** One run kept a file of 199 finds and recorded seven answers, three of them refusals with reasons. The answers were made up for the test. A different agent, not told the file existed, read it only after judging, offered no refused work again, and added 88 works without losing any. Another run came across a list of 1,039 works in a different form, made for other topics. It read that only after judging, kept its form, and added 214 works without changing any of the others. Not tested after months. |
| Hiding five works as a check | Shows a blind spot. Five is too few for a rate. |
| Relating, weighing and reporting | Assembled from published studies of the parts. The whole sequence hasn't been tested. |

So don't say this skill finds more than a plain search. That hasn't been shown.

To test it, set the pass mark first, then run the skill and a plain search at least three times each on a topic neither test used, and count hidden works on both lists.

The full records aren't published, because they hold titles from a person's library.
