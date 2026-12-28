// 种子题库：首次进入时自动载入的示例题（8 题 10 解）。
// 本地只保留题号（ojId）、所属题单（listName）与题解；题面在打开页面 / 导出时从 XDFOJ 实时获取，不落库。
// 可随时在题库中删除，不影响功能。

export const seedData = [
  {
    "id": "seed-p1010",
    "ojId": "P1010",
    "listName": "CSP-J 冲刺第 3 讲",
    "createdAt": "2026-12-20T01:00:00.000Z",
    "updatedAt": "2026-12-27T10:20:00.000Z",
    "solutions": [
      {
        "id": "sol-p1010-1",
        "title": "解法 1 · 字符串逐位相加",
        "tags": [
          "高精度",
          "字符串"
        ],
        "ideaMd": "### 思路\n\n把两个数分别存成字符串，**从低位向高位**逐位相加：\n\n- 用两个指针 `i`、`j` 分别指向两个字符串的末尾；\n- 每一位求和后取个位作为当前位答案，十位作为进位 `carry`；\n- 字符串遍历完后，若 `carry` 仍为 1，需要在答案最前面补 `1`。\n\n> 时间复杂度 $O(\\max(|A|, |B|))$，空间复杂度 $O(\\max(|A|, |B|))$（存放答案字符串）。",
        "timeComplexity": "O(max(|A|, |B|))",
        "spaceComplexity": "O(max(|A|, |B|))",
        "codes": [
          {
            "id": "code-p1010-1a",
            "lang": "cpp",
            "code": "#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    string a, b, ans;\n    cin >> a >> b;\n    int i = a.size() - 1, j = b.size() - 1, carry = 0;\n    while (i >= 0 || j >= 0 || carry) {\n        int s = carry;\n        if (i >= 0) s += a[i--] - '0';\n        if (j >= 0) s += b[j--] - '0';\n        ans += char('0' + s % 10);\n        carry = s / 10;\n    }\n    reverse(ans.begin(), ans.end());\n    cout << ans << '\\n';\n    return 0;\n}"
          },
          {
            "id": "code-p1010-1b",
            "lang": "python",
            "code": "a, b = input().split()\ni, j, carry = len(a) - 1, len(b) - 1, 0\nres = []\nwhile i >= 0 or j >= 0 or carry:\n    s = carry\n    if i >= 0:\n        s += int(a[i]); i -= 1\n    if j >= 0:\n        s += int(b[j]); j -= 1\n    res.append(str(s % 10))\n    carry = s // 10\nprint(''.join(reversed(res)))"
          }
        ],
        "notes": "字符串遍历完后不要忘记检查 carry；输出结果前记得 reverse。",
        "includeNotesInPdf": false
      },
      {
        "id": "sol-p1010-2",
        "title": "做法二：按位拆分，模拟竖式进位",
        "tags": [
          "高精度",
          "字符串",
          "模拟"
        ],
        "ideaMd": "### 思路\n\n把两个数分别存成字符串，**从低位向高位**逐位相加。\n\n设当前位之和为 $s = a_i + b_i + carry$：\n\n- 若 $s \\ge 10$，则 $s \\leftarrow s - 10$，进位 $carry = 1$\n- 否则 $carry = 0$\n\n最高位仍有进位时，在答案最前面补 `1`。",
        "timeComplexity": "O(max(|A|, |B|))",
        "spaceComplexity": "O(1)",
        "codes": [
          {
            "id": "code-p1010-2a",
            "lang": "cpp",
            "code": "#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    string a, b, ans;\n    cin >> a >> b;\n    int i = a.size() - 1, j = b.size() - 1, carry = 0;\n    while (i >= 0 || j >= 0 || carry) {\n        int s = carry;\n        if (i >= 0) s += a[i--] - '0';\n        if (j >= 0) s += b[j--] - '0';\n        ans += char('0' + s % 10);\n        carry = s / 10;\n    }\n    reverse(ans.begin(), ans.end());\n    cout << ans << '\\n';\n    return 0;\n}"
          },
          {
            "id": "code-p1010-2b",
            "lang": "python",
            "code": "a, b = input().split()\ni, j, carry = len(a) - 1, len(b) - 1, 0\nres = []\nwhile i >= 0 or j >= 0 or carry:\n    s = carry\n    if i >= 0:\n        s += int(a[i]); i -= 1\n    if j >= 0:\n        s += int(b[j]); j -= 1\n    res.append(str(s % 10))\n    carry = s // 10\nprint(''.join(reversed(res)))"
          }
        ],
        "notes": "最后一位加完后若 carry 仍为 1，记得在答案最前面补 '1'；答案用字符串逆序输出，不要输出前导零。",
        "includeNotesInPdf": true
      }
    ]
  },
  {
    "id": "seed-p1005",
    "ojId": "P1005",
    "listName": "CSP-J 冲刺第 3 讲",
    "createdAt": "2026-12-18T02:00:00.000Z",
    "updatedAt": "2026-12-26T02:05:00.000Z",
    "solutions": [
      {
        "id": "sol-p1005-1",
        "title": "解法 1 · 模拟 + 差分数组",
        "tags": [
          "模拟",
          "差分"
        ],
        "ideaMd": "### 思路\n\n每次把区间 `[l, r]` 内的所有数加上 `d`。如果逐个修改，总复杂度是 $O(nm)$。\n\n用差分数组 `diff`：区间加 `d` 等价于 `diff[l] += d`、`diff[r + 1] -= d`。所有操作结束后做一遍前缀和，就得到每个机器人累计的位移量，再加回初始位置即可。",
        "timeComplexity": "O(n + m)",
        "spaceComplexity": "O(n)",
        "codes": [
          {
            "id": "code-p1005-1",
            "lang": "cpp",
            "code": "#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    ios::sync_with_stdio(false);\n    cin.tie(nullptr);\n    int n, m; cin >> n >> m;\n    vector<long long> x(n + 1), diff(n + 3, 0);\n    for (int i = 1; i <= n; i++) cin >> x[i];\n    while (m--) {\n        int l, r; long long d;\n        cin >> l >> r >> d;\n        diff[l] += d;\n        diff[r + 1] -= d;\n    }\n    long long cur = 0;\n    for (int i = 1; i <= n; i++) {\n        cur += diff[i];\n        cout << x[i] + cur << (i == n ? '\\n' : ' ');\n    }\n    return 0;\n}"
          }
        ],
        "notes": "差分数组要开 n + 2 大小，防止 r = n 时 r + 1 越界。",
        "includeNotesInPdf": true
      },
      {
        "id": "sol-p1005-2",
        "title": "解法 2 · 前缀和还原修改量",
        "tags": [
          "前缀和"
        ],
        "ideaMd": "### 思路\n\n换一个角度理解：把所有修改量看成数组 `add`，最终每个位置的修改量就是前缀和。\n\n记录每个位置开始、结束的修改，最后求前缀和得到每个机器人的总位移。实质上与差分数组相同，只是写成了「先打标记、再求前缀和」的形式。",
        "timeComplexity": "O(n + m)",
        "spaceComplexity": "O(n)",
        "codes": [
          {
            "id": "code-p1005-2",
            "lang": "python",
            "code": "import sys\ninput = sys.stdin.readline\n\nn, m = map(int, input().split())\nx = list(map(int, input().split()))\nadd = [0] * (n + 2)\nfor _ in range(m):\n    l, r, d = map(int, input().split())\n    add[l - 1] += d\n    add[r] -= d\n\ncur = 0\nans = []\nfor i in range(n):\n    cur += add[i]\n    ans.append(str(x[i] + cur))\nprint(' '.join(ans))"
          }
        ],
        "notes": "",
        "includeNotesInPdf": false
      }
    ]
  },
  {
    "id": "seed-c2n02",
    "ojId": "C2N02",
    "listName": "CSP-J 冲刺第 3 讲",
    "createdAt": "2026-12-19T06:00:00.000Z",
    "updatedAt": "2026-12-24T12:02:00.000Z",
    "solutions": [
      {
        "id": "sol-c2n02-1",
        "title": "解法 1 · 异或性质",
        "tags": [
          "位运算"
        ],
        "ideaMd": "### 思路\n\n异或运算满足交换律和结合律，并且 $x \\oplus x = 0$、$x \\oplus 0 = x$。\n\n把所有筷子的长度全部异或起来，成对的筷子会两两抵消为 0，最后剩下的就是落单筷子的长度。",
        "timeComplexity": "O(n)",
        "spaceComplexity": "O(1)",
        "codes": [
          {
            "id": "code-c2n02-1",
            "lang": "cpp",
            "code": "#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    ios::sync_with_stdio(false);\n    cin.tie(nullptr);\n    int n, x, ans = 0;\n    cin >> n;\n    while (n--) {\n        cin >> x;\n        ans ^= x;\n    }\n    cout << ans << '\\n';\n    return 0;\n}"
          }
        ],
        "notes": "",
        "includeNotesInPdf": false
      }
    ]
  },
  {
    "id": "seed-p1017",
    "ojId": "P1017",
    "listName": "CSP-J 冲刺第 3 讲",
    "createdAt": "2026-12-17T00:30:00.000Z",
    "updatedAt": "2026-12-22T08:40:00.000Z",
    "solutions": [
      {
        "id": "sol-p1017-1",
        "title": "解法 1 · 试除法（平方根优化）",
        "tags": [
          "枚举",
          "数学"
        ],
        "ideaMd": "### 思路\n\n若 $n$ 不是质数，则它一定有一个不超过 $\\sqrt{n}$ 的因子。\n\n从 2 枚举到 $\\lfloor\\sqrt{n}\\rfloor$，如果能整除就说明不是质数。为了避免 `i * i` 溢出，循环条件写成 `i <= n / i`。",
        "timeComplexity": "O(√n)",
        "spaceComplexity": "O(1)",
        "codes": [
          {
            "id": "code-p1017-1",
            "lang": "cpp",
            "code": "#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    long long n;\n    cin >> n;\n    bool ok = n >= 2;\n    for (long long i = 2; i <= n / i; i++) {\n        if (n % i == 0) { ok = false; break; }\n    }\n    cout << (ok ? \"YES\" : \"NO\") << '\\n';\n    return 0;\n}"
          }
        ],
        "notes": "n = 1 不是质数；枚举到平方根即可，不需要枚举到 n - 1。",
        "includeNotesInPdf": true
      }
    ]
  },
  {
    "id": "seed-p1014",
    "ojId": "P1014",
    "listName": "CSP-J 冲刺第 3 讲",
    "createdAt": "2026-12-16T01:00:00.000Z",
    "updatedAt": "2026-12-28T00:30:00.000Z",
    "solutions": [
      {
        "id": "sol-p1014-1",
        "title": "解法 1 · 转十进制再转回 k 进制",
        "tags": [
          "进制"
        ],
        "ideaMd": "### 思路\n\n先把两个 $k$ 进制数按权展开转成十进制，相加后再用**短除法**转回 $k$ 进制。\n\n字母 `A`–`Z` 分别表示 10–35，转换时注意大小写统一。",
        "timeComplexity": "O(len)",
        "spaceComplexity": "O(len)",
        "codes": [
          {
            "id": "code-p1014-1",
            "lang": "cpp",
            "code": "#include <bits/stdc++.h>\nusing namespace std;\n\nlong long toDec(const string& s, int k) {\n    long long v = 0;\n    for (char c : s) {\n        int d = isdigit(c) ? c - '0' : toupper(c) - 'A' + 10;\n        v = v * k + d;\n    }\n    return v;\n}\n\nstring fromDec(long long v, int k) {\n    if (v == 0) return \"0\";\n    string s;\n    while (v > 0) {\n        int d = v % k;\n        s += d < 10 ? char('0' + d) : char('A' + d - 10);\n        v /= k;\n    }\n    reverse(s.begin(), s.end());\n    return s;\n}\n\nint main() {\n    int k; string a, b;\n    cin >> k >> a >> b;\n    cout << fromDec(toDec(a, k) + toDec(b, k), k) << '\\n';\n    return 0;\n}"
          }
        ],
        "notes": "",
        "includeNotesInPdf": false
      },
      {
        "id": "sol-p1014-2",
        "title": "解法 2 · 逐位相加（模拟竖式）",
        "tags": [
          "进制",
          "高精度"
        ],
        "ideaMd": "### 思路\n\n不转成十进制，直接按照 $k$ 进制**从低位向高位**相加：当前位之和 $s = a_i + b_i + carry$，当前位写 $s \\bmod k$，新的进位为 $\\lfloor s / k \\rfloor$。",
        "timeComplexity": "O(max(|A|, |B|))",
        "spaceComplexity": "O(max(|A|, |B|))",
        "codes": [
          {
            "id": "code-p1014-2",
            "lang": "python",
            "code": "k = int(input())\na, b = input().split()\ndigit = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'\n\ni, j, carry, res = len(a) - 1, len(b) - 1, 0, []\nwhile i >= 0 or j >= 0 or carry:\n    s = carry\n    if i >= 0:\n        s += digit.index(a[i]); i -= 1\n    if j >= 0:\n        s += digit.index(b[j]); j -= 1\n    res.append(digit[s % k])\n    carry = s // k\nprint(''.join(reversed(res)))"
          }
        ],
        "notes": "",
        "includeNotesInPdf": false
      }
    ]
  },
  {
    "id": "seed-c1n05",
    "ojId": "C1N05",
    "listName": "语法入门 第 3 讲",
    "createdAt": "2026-12-18T00:00:00.000Z",
    "updatedAt": "2026-12-18T02:05:00.000Z",
    "solutions": []
  },
  {
    "id": "seed-p1009",
    "ojId": "P1009",
    "listName": "语法入门 第 6 讲",
    "createdAt": "2026-12-14T02:00:00.000Z",
    "updatedAt": "2026-12-15T13:10:00.000Z",
    "solutions": [
      {
        "id": "sol-p1009-1",
        "title": "解法 1 · 按位加权求和",
        "tags": [
          "字符串",
          "模拟"
        ],
        "ideaMd": "### 思路\n\n从前 9 位数字求出加权和：$S = \\sum_{i=1}^{9} i \\times d_i$，校验码为 $S \\bmod 11$（结果是 10 时写作 `X`）。\n\n把算出的校验码与原串最后一位比较，相同输出 `Right`，否则输出替换最后一位后的 ISBN。",
        "timeComplexity": "O(1)",
        "spaceComplexity": "O(1)",
        "codes": [
          {
            "id": "code-p1009-1",
            "lang": "cpp",
            "code": "#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    string s;\n    cin >> s;\n    int sum = 0;\n    for (int i = 0; i < 9; i++) sum += (i + 1) * (s[i] - '0');\n    int c = sum % 11;\n    char check = c == 10 ? 'X' : char('0' + c);\n    if (s[9] == check) {\n        cout << \"Right\" << '\\n';\n    } else {\n        s[9] = check;\n        cout << s << '\\n';\n    }\n    return 0;\n}"
          }
        ],
        "notes": "",
        "includeNotesInPdf": false
      }
    ]
  },
  {
    "id": "seed-c1n13",
    "ojId": "C1N13",
    "listName": "语法入门 第 3 讲",
    "createdAt": "2026-12-14T06:00:00.000Z",
    "updatedAt": "2026-12-14T07:30:00.000Z",
    "solutions": [
      {
        "id": "sol-c1n13-1",
        "title": "解法 1 · 枚举鸡的数量",
        "tags": [
          "枚举"
        ],
        "ideaMd": "### 思路\n\n枚举鸡的数量 `c`（从 0 到 `h`），那么兔的数量就是 `h - c`。\n\n只要满足 `2 * c + 4 * (h - c) == f`，就找到了答案。",
        "timeComplexity": "O(h)",
        "spaceComplexity": "O(1)",
        "codes": [
          {
            "id": "code-c1n13-1",
            "lang": "cpp",
            "code": "#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    int h, f;\n    cin >> h >> f;\n    for (int c = 0; c <= h; c++) {\n        int r = h - c;\n        if (2 * c + 4 * r == f) {\n            cout << c << ' ' << r << '\\n';\n            return 0;\n        }\n    }\n    return 0;\n}"
          }
        ],
        "notes": "",
        "includeNotesInPdf": false
      }
    ]
  }
]
