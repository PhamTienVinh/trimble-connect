# Thiết kế lại trải nghiệm DDC Statistics

## Checklist cải tiến 2.1.0

### Phiên 1 · Thao tác trực tiếp

- [x] Đưa các lệnh chọn, cô lập, bỏ chọn, mở nhóm, thu nhóm, quét lại và đặt lại ra hai thanh thao tác giống nhau trong Đối tượng và Thống kê. Ở Nhãn 3D, hiện riêng nút cập nhật và khôi phục góc nhìn.
- [x] Cho phép thanh nút xuống dòng ở panel hẹp. Dùng màu nhấn cho thao tác chọn, giữ tên và icon ở mọi chiều rộng. Nút tạm thời chưa dùng được vẫn có vị trí cố định.
- [x] Đối chiếu phạm vi của **Chọn** trong Thống kê với số dòng hiện tại, gồm nhóm và thành viên chưa vẽ. Khi mở tất cả nhóm, nạp thêm thành viên theo cuộn.

### Phiên 2 · Dòng cấu kiện

- [x] Tách tên, mã cuối, loại và model. Dành vùng riêng cho ID để phân biệt các dầm cùng tiết diện. Hiện tên đầy đủ qua tiêu đề hoặc khung thuộc tính.
- [x] Dùng cùng cấu trúc dòng trong Đối tượng, Thống kê và danh sách Nhãn 3D. Tách checkbox để chọn với nút tên để xem thuộc tính. Giữ cuộn liên tục và phân biệt lựa chọn với cấu kiện đang xem.
- [x] Kiểm tra bố cục trong trình duyệt tại 320, 360, 603, 709, 730 và 840 px. Kiểm thử hai dầm cùng tên, ID gần giống nhau và giá trị thiếu.

### Phiên 3 · Kiểm thử và phát hành

- [x] Chạy kiểm thử tự động và kiểm tra lệnh trực tiếp trong Viewer giả lập. Đối chiếu thao tác chọn, cô lập, khôi phục và cuộn qua danh sách 3.136 cấu kiện.
- [ ] Nghiệm thu trên dự án thật. Đối chiếu ID trong danh sách với Viewer, thử luồng lọc rồi chọn và đo độ mượt khi mở các nhóm lớn.

### Phiên tiếp theo · Giảm thời gian đọc danh sách

- [ ] Thử hai mật độ dòng **Gọn** và **Chi tiết**. So số thanh nhìn thấy cùng lúc ở panel 600 px, giữ ID dễ đọc ở cả hai chế độ.
- [ ] Thử ghim một thuộc tính phụ như tiết diện, vật liệu hoặc khối lượng. Kiểm tra khả năng nhận ra các thanh trùng tên và giữ chiều cao dòng ổn định.

## Bản 2.0.0

- [x] Thay hệ giao diện cho Đối tượng, Thống kê, Nhãn 3D và khung thuộc tính. Dùng chung một stylesheet và bộ nút, viền focus, trạng thái hover và nhấn. Hiện phiên bản ngay trên thanh tiêu đề.
- [x] Dành một dòng cho cụm chỉ có bản ghi Assembly. Tách mã cuối trong tên IFC dạng `Tên:123456` xuống dòng thông tin để dễ phân biệt các cấu kiện trùng phần tên.
- [x] Đưa tổng thể tích, diện tích và khối lượng lên đầu Thống kê. Tách nút hiện nhãn, phạm vi và cài đặt khỏi danh sách nhãn.
- [x] Tách build và deploy trên GitHub Actions. Bước phát hành nhận đúng artifact đã tải lên, manifest trỏ đến URL kèm phiên bản.
- [ ] Đối chiếu giao diện và dữ liệu trên dự án Trimble Connect thật.

Ngày 03/12/2026 · Bản cơ sở 1.3.0 · Bản triển khai 1.4.0

Đã kiểm thử bản triển khai trong Chrome với panel 320, 360, 550, 730 và 840 px. Bộ dữ liệu Đối tượng có 3.136 bản ghi từ hai mô hình giả lập. Bộ dữ liệu Thống kê và Nhãn 3D có 244 bản ghi. Dự án Trimble Connect thật và các phép đo hiệu năng lặp lại nằm trong phiên nghiệm thu.

## Thiết kế đề xuất

**Tìm → xem cấu kiện → thao tác trên đúng phạm vi.** Ba tab dùng chung vùng được chọn trong mô hình và cùng một khung **Thuộc tính cấu kiện**. Người dùng có thể bắt đầu từ danh sách Đối tượng, một dòng trong Thống kê, một nhãn hoặc chính cấu kiện trong Viewer.

| Vùng | Bố cục và thao tác |
| --- | --- |
| Đầu panel | Tên công cụ, trạng thái kết nối gọn và ba tab có icon kèm chữ. Tab đang mở có nền nhẹ, đường nhấn và trạng thái focus rõ. |
| Thanh lọc | Ô tìm, nút **Lọc** kèm số điều kiện, **Nhóm theo** và các điều kiện đang áp dụng. Mỗi thẻ lọc có nút gỡ riêng. Ở panel hẹp, thẻ tự xuống dòng. |
| Thanh hành động | Khi có kết quả, hiện **Chọn N kết quả**. Khi có vùng chọn, ưu tiên **Chỉ hiện đã chọn** và hiện số đã chọn. Các lệnh quét lại, mở hoặc thu gọn nhóm vào menu **Thêm thao tác**. Có tên riêng cho **Bỏ chọn** và **Hiện lại toàn bộ**. |
| Danh sách | Cuộn liên tục. Dòng cấu kiện có tên và dòng phụ chứa mã, loại hoặc model cần thiết. Trạng thái đang xem và trạng thái đã đánh dấu để thao tác hàng loạt có dấu hiệu riêng. Mũi tên thu gọn nhóm, checkbox và tên có vùng bấm độc lập. |
| Thuộc tính | Từ khoảng 840 px, đặt cạnh danh sách trong panel. Ở panel hẹp, mở ngay dưới dòng đang xem. Nếu cấu kiện được chọn trong Viewer nằm ngoài danh sách lọc, hiện thẻ thuộc tính dưới thanh lọc và báo rõ phạm vi. Đóng thẻ trả focus về nơi mở, giữ vị trí cuộn. |

```text
Panel rộng
┌───────────────────────────────────────────────────────────────────┐
│ DDC Statistics                                     ● Đã kết nối │
│ Đối tượng          Thống kê          Nhãn 3D                       │
├────────────────────────────────┬──────────────────────────────────┤
│ Tìm tên, mã, thuộc tính   Lọc 2  │ Cấu kiện đang xem                 │
│ Assembly Pos = A-04     Có Revit│ Dầm biên A-04 · Tekla              │
│ 64 kết quả · 1 đã chọn         │ [Đến cấu kiện] [Chỉ hiện đã chọn]  │
│ ▾ A-04 · Cụm dầm biên          │ Tổng quan · Thuộc tính gốc        │
│   ☑ Dầm biên A-04              │ Tiết diện       H400×200          │
│      B-21 · Mô hình kết cấu    │ Vật liệu        S355              │
│   ☐ Bản mã liên kết            │ Khối lượng Net  125,40 kg         │
└────────────────────────────────┴──────────────────────────────────┘

Panel hẹp
  Điều hướng → Tìm và lọc → Số kết quả → Danh sách cuộn
  Dòng đang xem → Thuộc tính tóm tắt mở ngay dưới dòng
```

Minh họa dùng dữ liệu mẫu. Tại 360 px, ưu tiên tên cấu kiện, mã và thông tin chính. Tại 550–839 px, tăng vùng bảng và độ dài dòng tên. Chốt ngưỡng cột bên cạnh bằng kiểm tra kích thước panel thật, gồm cả chiều cao thấp và mức zoom trình duyệt 200%.

## Hệ hình ảnh và tương tác

| Thành phần | Quy cách dự kiến |
| --- | --- |
| Màu | Nền xám xanh nhạt `#F4F7FA`, vùng dữ liệu trắng, chữ `#17263A`, nét viền `#D9E2EE`. Xanh `#1D4ED8` cho hành động chính và trạng thái chọn, xanh lá cho xuất Excel, tím cho điều khiển nhãn, hổ phách cho cô lập hoặc cảnh báo. Luôn có chữ hoặc icon để nhận biết trạng thái. |
| Chữ | **Be Vietnam Pro** cho dấu tiếng Việt, có **Segoe UI** dự phòng. Cỡ nội dung 14 px, tên cấu kiện 14–15 px, tiêu đề panel 16 px, thông tin phụ 12–13 px. Dùng chữ số cùng độ rộng cho số liệu, căn phải số và giữ đơn vị đi kèm. Đóng gói font cần thiết trong bản build. [Be Vietnam Pro](https://github.com/bettergui/BeVietnamPro) |
| Icon | Một bộ SVG nét mảnh cho tìm kiếm, lọc, nhóm, chi tiết, định vị, Excel, nhãn và các trạng thái. Dùng cỡ 16–18 px nhất quán. Nút quan trọng có chữ, nút chỉ dùng icon có tên cho trình đọc màn hình và tooltip ngắn. [Tham khảo Lucide](https://lucide.dev/guide/) |
| Hình khối | Khung bo 12 px, nút và ô nhập bo 8 px, thẻ trạng thái bo tròn. Khoảng cách chính 8 / 12 / 16 px. Viền mảnh phân tách vùng dữ liệu. Bóng nhẹ dùng cho menu hoặc lớp nổi. |
| Rê chuột và bàn phím | Chuyển nền, màu viền nhẹ trong 120–160 ms. Hàng và nút giữ vị trí khi rê chuột. Dùng focus ring rõ, focus được cuộn vào vùng nhìn thấy. Vùng bấm nút khoảng 36 px và tăng lên 44 px khi dùng cảm ứng. Tôn trọng `prefers-reduced-motion`. Mục tiêu tương phản chữ thường 4,5:1. [WCAG 2.2](https://www.w3.org/TR/WCAG22/) |

Các mẫu tham khảo dẫn đến bốn quyết định thiết kế.

- **Revit Properties Palette** cập nhật theo đối tượng được chọn. Áp dụng để đưa thuộc tính lên ngay khi bấm cấu kiện và giải thích nguồn thuộc tính instance hoặc type khi model cung cấp. [Autodesk Revit](https://help.autodesk.com/cloudhelp/2024/ENU/Revit-GetStarted/files/GUID-A764EA7A-FE26-469B-857C-F3A70812FC34.htm)
- **Tekla Organizer và Trimble Connect Organizer** giữ quan hệ giữa cấu kiện, cụm và thuộc tính dùng để nhóm. Áp dụng vào cây Assembly, chế độ nhóm và lựa chọn thuộc tính có số lượng kết quả. [Tekla Organizer](https://support.tekla.com/doc/tekla-structures/2026/mod_viewing_object_properties_in_object_browser) · [Trimble Connect Organizer](https://help.trimble.com/doc/trimble-connect/trimble-connect/connect-for-browsers-3d-viewer/organizer/rule-based-organizer-groups/rule-definition)
- **IBM Carbon Data Table** có hàng mở rộng và thanh thao tác theo vùng chọn. Dùng mẫu này để xem thành viên ngay trong nhóm và gom lệnh áp dụng cho nhiều cấu kiện. [Carbon Data Table](https://www.carbondesignsystem.com/building-blocks/core/components/data-table/guidelines)
- **Microsoft Fluent 2** phân cấp chữ và dùng icon theo chức năng. Áp dụng vào độ ưu tiên của tên cấu kiện, mã, số lượng và nút. [Fluent 2 Typography](https://fluent2.microsoft.design/typography) · [Fluent 2 Iconography](https://fluent2.microsoft.design/iconography)

## Checklist triển khai theo phiên

### Phiên 1 · Khung chung và giảm nhiễu

- [ ] Chụp mốc 1.3.0 cho cả ba tab tại 360 và 730 px. Ghi số thao tác thực tế của các luồng bên dưới và đo chiều cao còn lại cho danh sách.
- [x] Chỉnh khung, tab, thanh công cụ và các trạng thái chờ model, đang quét, không có kết quả, mất kết nối và thử lại. Dùng token chung cho màu, chữ, viền, bo góc, khoảng cách và hiệu ứng.
- [x] Rà các luật CSS cùng áp lên nút, danh sách và bảng ở `src/styles.css` và `src/panel.css`. Chuyển dần theo từng thành phần và kiểm thử panel hẹp sau mỗi lần chuyển.
- [x] Gom thao tác ít dùng vào menu **Thêm thao tác**. Giữ trạng thái hover, focus, đang chạy và lỗi nhất quán giữa tab.

### Phiên 2 · Đối tượng và bộ lọc Assembly, Tekla, Revit

- [x] Thêm chip điều kiện đang áp dụng và nút xóa từng điều kiện. Tìm theo tên trường hoặc tên bộ thuộc tính, kể cả property set IFC và thuộc tính tùy biến.
- [x] Giữ các toán tử bằng, chứa, lớn/nhỏ và có/thiếu giá trị. Tìm tên tiếng Việt có dấu hoặc không dấu. So mã chính xác theo giá trị trường. Gắn tên bộ thuộc tính trên chip của điều kiện gốc.
- [x] Lọc ngay khi điều kiện hợp lệ, có số kết quả và trạng thái rỗng rõ. Giữ phạm vi **Kết quả lọc** độc lập với vùng **Đã chọn** và trạng thái **Đang hiện trong Viewer**.
- [x] Thiết kế lại dòng và cây nhóm. Bấm tên để xem, checkbox để thêm hoặc bớt vùng chọn, mũi tên để mở nhóm. Đảm bảo Shift, chọn nhóm và chọn toàn bộ kết quả đi qua mọi phần của danh sách.

### Phiên 3 · Một khung thuộc tính cho toàn bộ dự án

- [x] Làm khung **Tổng quan** với tên, mã, model, phần mềm nguồn, IFC Class, tầng, Assembly cha, mã cấu kiện, vật liệu, tiết diện và định lượng có đơn vị. Các giá trị dài xuống dòng hoặc có nút sao chép.
- [x] Làm vùng **Thuộc tính gốc** có tìm kiếm. Mở nhóm khớp khi tìm và ghi số trường. Bao phủ nhóm chuẩn hóa và các property set Viewer đã trả về. Hiện tên bộ gốc, giá trị nhiều dòng, số 0 và trường trống theo dữ liệu nguồn.
- [x] Ở một cấu kiện, cập nhật thuộc tính trực tiếp. Ở nhiều cấu kiện, hiện số lượng và thông tin chung, ghi **Nhiều giá trị** với trường không đồng nhất. Cho phép chuyển cấu kiện đang xem trong vùng chọn.
- [x] Tái sử dụng khóa `modelId:id` và sự kiện `selection-changed`. Cập nhật hoặc dọn chi tiết khi vùng chọn rỗng, model bị gỡ hoặc quét lại. Tác vụ **Đến cấu kiện** gửi đúng model và runtime ID cho Viewer.

### Phiên 4 · Thống kê, chọn nhóm và Excel

- [x] Đặt phạm vi, nhóm theo và xuất Excel trên một thanh. Dùng cùng cách gọi **Toàn dự án**, **Đã lọc** và **Đã chọn**. Hiện phạm vi và số dòng trong thanh tổng quan.
- [x] Giữ tiêu đề và tổng trong vùng nhìn ở bảng rộng. Ở panel hẹp, mỗi nhóm có tên, số lượng và vùng định lượng đọc theo dòng. Đặt Gross và Net cùng đơn vị, căn thẳng chữ số. Mở nhóm tại chỗ và cuộn để tải thêm thành viên.
- [x] Bấm tên thành viên để xem trong khung thuộc tính. Checkbox nhóm tác động lên cả danh sách thành viên, kể cả dòng chưa vẽ. Tách trạng thái truy vấn rỗng, thiếu định lượng và lỗi xuất.
- [ ] So sánh số dòng và tổng trên bảng với Excel ở từng phạm vi. Xác nhận chính sách cộng của Assembly chống cộng lặp và kiểm tra model có runtime ID trùng.

### Phiên 5 · Nhãn 3D và nhận diện trên Viewer

- [x] Giảm thanh đầu xuống còn **Hiện/Ẩn nhãn**, **Phạm vi** và **Chế độ hiển thị**. Mở phần cài đặt để sửa nội dung, loại cấu kiện, mật độ, màu, cỡ chữ và vị trí. Mẫu ngay trong khu vực cài đặt phản ánh cấu hình đang chọn.
- [x] **Gọn theo góc nhìn** ưu tiên cấu kiện đang xem, vùng chọn và các nhãn còn phù hợp từ khung trước. **Toàn phạm vi** là chế độ mặc định, nạp theo lô tất cả đối tượng có vị trí và nội dung hợp lệ.
- [ ] Hiện trạng thái tổng phạm vi, đã kiểm tra, đang hiển thị, thiếu vị trí, thiếu trường và lỗi Viewer. Ở chế độ Gọn, giải thích số nhãn được thu gọn do mật độ khi đo được thông tin này. Danh sách cuộn vẫn tra được toàn phạm vi. Bấm nhãn hoặc dòng để xem thông tin, giữ thao tác zoom theo cấu hình.
- [ ] Kiểm tra hai model nạp đồng thời, đổi phạm vi nhanh, ẩn/hiện, tạm dừng/tiếp tục và khôi phục góc nhìn. Đo tải nhãn đợt đầu, độ mượt khi xoay, ảnh hưởng bộ nhớ và việc bỏ phản hồi cũ khi đổi cấu hình.

### Phiên 6 · Nghiệm thu và phát hành

- [ ] Chạy `npm test` và `npm run build`. Kiểm tra bằng trình duyệt ở 320, 360, 550, 730 và 840 px, kèm zoom 200%, bàn phím và chế độ giảm chuyển động.
- [ ] Dùng bộ dữ liệu 3.136 đối tượng làm mốc. Cuộn đến dòng cuối, tìm tên dài và trùng, chọn liên tục, chuyển tab rồi trở về, mở nhóm lớn, đối chiếu tổng và Excel. Thử cả cuộn nhanh qua mốc tải thêm trong Thống kê.
- [ ] Kiểm tra dự án Trimble Connect người dùng đã gửi. Đối chiếu ít nhất một cụm Assembly, các mẫu Tekla/Revit mà dự án có và một cấu kiện thiếu dữ liệu. Ghi rõ số lượng, tốc độ và phiên bản Viewer quan sát được.
- [ ] Sau khi bản triển khai đạt các tiêu chí, đồng bộ mã và manifest qua GitHub Pages. Kiểm tra lại extension được nhúng trong Trimble Connect và xác nhận số phiên bản đang chạy.

## Cách đo kết quả

| Luồng | Mục tiêu nghiệm thu |
| --- | --- |
| Xem thông tin cấu kiện | Một lần bấm vào tên hoặc cấu kiện trong Viewer mở tổng quan trong tab hiện tại. Từ đó có một bước để tìm trong thuộc tính gốc. |
| Tìm và chọn | Gõ hoặc đổi bộ lọc cập nhật số kết quả trực tiếp. Một nút chọn đúng N kết quả trên toàn phạm vi. Xóa một chip giữ các điều kiện khác. |
| Lọc rồi thống kê hoặc gắn nhãn | Sau khi có bộ lọc, hai thao tác gồm chuyển tab và chọn **Đã lọc**. Tên phạm vi và số lượng xác nhận ngay trên màn hình. |
| Cuộn và đọc | Không có nút chuyển trang. Đến được dòng cuối bằng chuột hoặc bàn phím. Tên dài, chữ có dấu, đơn vị và hành động luôn đọc được ở cỡ panel thử nghiệm. Thanh cố định không che hàng có focus. |
| Hiệu năng | Đề xuất mốc p95 ≤100 ms cho phản hồi chọn dòng từ dữ liệu đã tải và ≤300 ms cho cập nhật lọc với 3.136 dòng trên máy thử. Đo riêng thời gian gọi Viewer, công bố cấu hình máy, cỡ panel và số lượng bản ghi. |
| Độ chính xác | Kiểm tra cùng khóa model và runtime ID ở cây, bảng, nhãn, Viewer và Excel. Đối chiếu số 0, dữ liệu thiếu, trường trùng tên ở các bộ gốc khác nhau và tổng cấp cụm. |

## Điểm nối triển khai trong mã

| Khu vực | Điểm bắt đầu và ràng buộc |
| --- | --- |
| Khung chung | [`index.html`](../index.html#L17), [`initTabs`](../src/main.js#L55), [`panel.css`](../src/panel.css#L1) và [`styles.css`](../src/styles.css#L7). Giữ thao tác phím mũi tên, Home và End của tab. |
| Lọc, nhóm và chọn | [`applyObjectFilters`](../src/objectExplorer.js#L2491) kiểm tra chữ ký bộ lọc trước khi vẽ lại. [`buildFieldCatalog`](../src/objectCatalog.js#L83) phân biệt thuộc tính gốc theo tên bộ và tên trường. [`handleTreeClick`](../src/objectExplorer.js#L3091) xử lý checkbox và mở nhóm. Nút tên gửi yêu cầu xem thuộc tính. |
| Chọn dùng chung | [`setObjectSelection`](../src/objectExplorer.js#L240) cập nhật cây, tổng và phát sự kiện trước khi gửi Viewer. [`syncSelectionToViewer`](../src/objectExplorer.js#L3192) giữ thứ tự yêu cầu và bỏ lượt cũ. |
| Khung thuộc tính | [`initObjectInspector`](../src/objectInspector.js#L73) dùng danh mục [`FILTER_GROUPS`](../src/objectCatalog.js#L9), dữ liệu thuộc tính gốc và khóa model từ danh mục đối tượng. |
| Thống kê | [`updateStatistics`](../src/steelStatistics.js#L92) cập nhật khi tab mở. [`loadScrolledRows`](../src/steelStatistics.js#L189) bổ sung hàng theo vùng cuộn. [`exportExcel`](../src/steelStatistics.js#L266) đọc cùng phạm vi và truy vấn. Cần xác minh nguồn để phân biệt số 0 và ô trống trong bảng tổng, vì [`toStatisticsObject`](../src/statisticsData.js#L13) quy một số giá trị về 0 khi tính. |
| Nhãn 3D | [`reconcileLabels`](../src/labelManager.js#L1002) dùng mã lượt để bỏ phản hồi cũ và ưu tiên nhãn đã có vị trí ổn định. [`placeLabels`](../src/labelLayout.js#L53) kiểm tra va chạm theo vùng chiếu. |
| Kiểm thử | Mở rộng các tình huống đã có trong [quét đối tượng](../test/object-scan.test.js), [lọc và xuất Excel](../test/object-tools.test.js), [thống kê và hình học](../test/statistics-layout.test.js). Đo luồng người dùng trong trình duyệt với Viewer giả lập rồi đối chiếu Viewer thật. |

Bản triển khai có 8 kiểm thử tự động đạt. Kết quả thời gian mở khung trong vài lần chạy Chrome cục bộ dùng để phát hiện lỗi thao tác, chưa đủ để đánh giá p95. Độ phủ dữ liệu thuộc tính và độ mượt của Viewer cần được nghiệm thu trên dự án thật.
