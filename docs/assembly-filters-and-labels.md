# Kế hoạch nâng cấp bộ lọc Assembly và nhãn 3D

Ngày 03/12/2026 · Bản cơ sở `618acc9`

## Phiên 1 · Rà soát dự án

- [x] Đối chiếu luồng từ Workspace API qua Object Explorer, thống kê, Excel và công cụ số 3.
- [x] Đối chiếu manifest, bản build Vite và luồng GitHub Actions → GitHub Pages.
- [x] Xác định lỗi khi một model trả thiếu đối tượng, thuộc tính trùng tên khác bộ, bộ lọc cho tập rỗng và nhãn chồng nhau.

## Phiên 2 · Kiểm kê đối tượng và thuộc tính

- [x] Hợp nhất ID theo model, thử lại ID trả thiếu, giữ ID thiếu metadata và báo những model quét chưa đủ.
- [x] Giữ từng bộ thuộc tính và giá trị gốc, gồm trường tùy chỉnh, chuỗi dài, số 0 và `false`.
- [x] Nhận diện nguồn Tekla/Revit theo metadata. Giữ riêng Assembly Name, Assembly Pos, Assembly Position Code, Part Pos và phân loại Revit.

## Phiên 3 · Lọc, chọn và thống kê

- [x] Lọc kết hợp theo AND với điều kiện bằng, chứa, có/thiếu và so sánh số.
- [x] Chọn đúng tập kết quả theo model và runtime ID, kể cả hai model có ID giống nhau.
- [x] Giữ đối tượng thiếu dữ liệu trong số đếm và Excel. Bỏ giá trị tổng hợp của Assembly khi cộng định lượng chi tiết.

## Phiên 4 · Công cụ số 3

- [x] Tự hiện nhãn khi mở tab, ưu tiên đối tượng đang chọn và cho xem thông tin của đối tượng từ danh sách.
- [x] Dùng camera để giảm mật độ, ưu tiên nhãn không va chạm và giữ quyền truy cập đối tượng bị lược nhãn.
- [x] Tái sử dụng tọa độ và ảnh nhãn, giới hạn tải đồng thời, hủy cập nhật cũ và gỡ đúng icon của công cụ.

## Phiên 5 · Kiểm thử và phát hành

- [x] Kiểm thử tự động phản hồi API thiếu, ID trùng ở hai model, tập lọc rỗng, vị trí nhãn theo camera, chọn trong viewer giả lập và xuất Excel.
- [x] Build bản 1.1.0 và đối chiếu manifest với tài nguyên trong `dist`.
- [ ] Đọc lại bản phục vụ qua GitHub Pages cùng manifest sau khi đẩy main.
- [ ] Mở extension trong dự án Trimble Connect. Đối chiếu số lượng và thuộc tính với Data Table trên ít nhất một mô hình Tekla và một mô hình Revit.
- [ ] Đo độ trễ mở nhãn và kéo/xoay camera ở mức 10.000 và 50.000 đối tượng. Kiểm tra khoảng cách thực giữa nhãn, đơn vị tọa độ và trạng thái chọn trên Viewer.

Thuộc tính phụ thuộc dữ liệu mà Viewer đọc được và cấu hình xuất của model. Phiên kiểm tra thực tế cần dự án Trimble Connect có các mô hình mẫu. GitNexus ở thời điểm rà soát chậm 9 commit và chỉ được dùng để định hướng, các thay đổi dựa vào mã hiện tại và hợp đồng Workspace API.
